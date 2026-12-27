package mesh

import (
	"bufio"
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

// Event is one line of the office journal: something that happened to a
// machine or to one of its Claudes.
type Event struct {
	Time    time.Time `json:"t"`
	Kind    string    `json:"kind"` // online, offline, arrive, leave, limit, unlimit, tool, waiting, error, delegating, idle, sleeping
	Machine string    `json:"machine"`
	Title   string    `json:"title,omitempty"`
	Agent   *Agent    `json:"agent,omitempty"`
}

const (
	journalKeep  = 2000             // events kept in memory and on disk
	journalGrace = 20 * time.Second // after a start, peers reconnect: not news
)

// Journal records what happens in the office, whether or not a browser is
// open, and keeps it across restarts (journal.jsonl, one event per line).
type Journal struct {
	mu     sync.Mutex
	path   string
	start  time.Time
	events []Event
	onDisk int
	prev   map[string]Machine
	primed bool
}

// NewJournal loads the journal stored at path ("" keeps it in memory only).
func NewJournal(path string, now time.Time) *Journal {
	j := &Journal{path: path, start: now, prev: map[string]Machine{}}
	if path == "" {
		return j
	}
	f, err := os.Open(path)
	if err != nil {
		return j
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64<<10), 1<<20)
	for sc.Scan() {
		var e Event
		if json.Unmarshal(sc.Bytes(), &e) == nil && e.Kind != "" {
			j.events = append(j.events, e)
		}
	}
	j.onDisk = len(j.events)
	if len(j.events) > journalKeep {
		j.events = append([]Event(nil), j.events[len(j.events)-journalKeep:]...)
	}
	return j
}

// Observe compares v with the previous view and records the differences.
func (j *Journal) Observe(v View) {
	j.mu.Lock()
	defer j.mu.Unlock()
	var out []Event
	add := func(kind string, m Machine, a *Agent) {
		out = append(out, Event{Time: v.Time, Kind: kind, Machine: m.Name, Title: m.Title, Agent: a})
	}
	quiet := !j.primed || v.Time.Sub(j.start) < journalGrace
	for _, m := range v.Machines {
		pm, had := j.prev[m.Name]
		j.prev[m.Name] = m
		if quiet || !had {
			continue
		}
		if pm.Online != m.Online {
			if m.Online {
				add("online", m, nil)
			} else {
				add("offline", m, nil)
			}
		}
		if !m.Online || !pm.Online {
			continue // its Claudes did not arrive or leave: we just lost sight of them
		}
		before := map[string]Agent{}
		for _, a := range pm.Agents {
			before[a.SessionID] = a
		}
		for i := range m.Agents {
			a := m.Agents[i]
			p, ok := before[a.SessionID]
			delete(before, a.SessionID)
			if !ok {
				add("arrive", m, &a)
				continue
			}
			if a.Limited != p.Limited {
				if a.Limited {
					add("limit", m, &a)
				} else {
					add("unlimit", m, &a)
				}
			}
			if p.State == a.State && p.Tool == a.Tool && p.File == a.File {
				continue
			}
			switch {
			case a.State == "working" && (p.Tool != a.Tool || p.File != a.File):
				add("tool", m, &a)
			case a.State == "waiting" && p.State != "waiting":
				add("waiting", m, &a)
			case a.State == "error" && p.State != "error":
				add("error", m, &a)
			case a.State == "delegating" && p.State != "delegating":
				add("delegating", m, &a)
			case a.State == "idle" && deskState(string(p.State)):
				add("idle", m, &a)
			case a.State == "sleeping" && p.State != "sleeping":
				add("sleeping", m, &a)
			}
		}
		for _, a := range pm.Agents { // keep the order of the previous view
			if _, gone := before[a.SessionID]; gone {
				a := a
				add("leave", m, &a)
			}
		}
	}
	j.primed = true
	if len(out) == 0 {
		return
	}
	j.events = append(j.events, out...)
	if len(j.events) > journalKeep {
		j.events = append([]Event(nil), j.events[len(j.events)-journalKeep:]...)
	}
	j.save(out)
}

func deskState(s string) bool {
	switch s {
	case "working", "thinking", "delegating", "error", "waiting":
		return true
	}
	return false
}

// save appends the new events; once the file holds twice what we keep, it is
// rewritten with the kept ones only.
func (j *Journal) save(added []Event) {
	if j.path == "" {
		return
	}
	if err := os.MkdirAll(filepath.Dir(j.path), 0o700); err != nil {
		return
	}
	if j.onDisk+len(added) > 2*journalKeep {
		var buf bytes.Buffer
		enc := json.NewEncoder(&buf)
		for _, e := range j.events {
			enc.Encode(e)
		}
		tmp := j.path + ".tmp"
		if os.WriteFile(tmp, buf.Bytes(), 0o600) == nil && os.Rename(tmp, j.path) == nil {
			j.onDisk = len(j.events)
		}
		return
	}
	f, err := os.OpenFile(j.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	enc := json.NewEncoder(f)
	for _, e := range added {
		enc.Encode(e)
	}
	j.onDisk += len(added)
}

// Last returns the n most recent events, oldest first.
func (j *Journal) Last(n int) []Event {
	j.mu.Lock()
	defer j.mu.Unlock()
	if n <= 0 || n > len(j.events) {
		n = len(j.events)
	}
	return append([]Event{}, j.events[len(j.events)-n:]...)
}

// ServeHTTP answers GET /journal[?limit=n].
func (j *Journal) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	n, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if n <= 0 {
		n = 400
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(j.Last(n))
}
