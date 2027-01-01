package claudestate

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// Sub is a subagent of a Claude Code session: it runs inside the process of
// its session and has no terminal of its own.
type Sub struct {
	ID     string    `json:"id"`               // "agent-<id>", readable like a session
	Parent string    `json:"parent,omitempty"` // the subagent that started it, "" for the session itself
	Type   string    `json:"type"`
	Brain  string    `json:"brain,omitempty"`
	State  State     `json:"state"`
	Tool   string    `json:"tool,omitempty"`
	Done   bool      `json:"done,omitempty"`
	Since  time.Time `json:"since"` // started, or finished when done
}

const (
	maxSubsDone = 20               // finished subagents published per session, the last ones
	subSilence  = 15 * time.Minute // without a word for that long, a subagent was cut off
)

var subFile = regexp.MustCompile(`^(agent-[0-9A-Za-z_-]{1,58})\.meta\.json$`)

type subMeta struct {
	AgentType   string `json:"agentType"`
	Description string `json:"description"`
	Parent      string `json:"parentAgentId"`
	Model       string `json:"model"`
	Finished    bool   `json:"finished"`
}

type subCached struct {
	metaAt, bodyAt time.Time
	meta           subMeta
	read           bool // tr is the transcript as of bodyAt
	tr             transcriptInfo
}

// The files are looked at every second and nearly never change.
var subCache sync.Map // path without suffix -> subCached

type subEntry struct {
	id, base     string
	c            subCached
	metaAt, last time.Time
}

func subEntries(transcript string) []subEntry {
	if transcript == "" {
		return nil
	}
	dir := filepath.Join(strings.TrimSuffix(transcript, ".jsonl"), "subagents")
	files, _ := os.ReadDir(dir)
	var out []subEntry
	for _, f := range files {
		m := subFile.FindStringSubmatch(f.Name())
		if m == nil {
			continue
		}
		base := filepath.Join(dir, m[1])
		meta, err := os.Stat(base + ".meta.json")
		if err != nil {
			continue
		}
		e := subEntry{id: m[1], base: base, metaAt: meta.ModTime(), last: meta.ModTime()}
		if st, err := os.Stat(base + ".jsonl"); err == nil {
			e.last = st.ModTime()
		}
		if v, ok := subCache.Load(base); ok {
			e.c = v.(subCached)
		}
		if !e.c.metaAt.Equal(e.metaAt) {
			raw, err := os.ReadFile(base + ".meta.json")
			var sm subMeta
			if err != nil || json.Unmarshal(raw, &sm) != nil {
				continue // being written
			}
			e.c = subCached{metaAt: e.metaAt, meta: sm}
			subCache.Store(base, e.c)
		}
		out = append(out, e)
	}
	return out
}

// subagents returns the running subagents of a session, its last finished
// ones, and how many it finished itself in all. What they were asked comes
// from the conversation: see Titles.
func subagents(transcript string, now time.Time) (subs []Sub, finished int) {
	var done []Sub
	for _, e := range subEntries(transcript) {
		s := Sub{ID: e.id, Type: "subagent", Brain: brainOf(e.c.meta.Model), State: Idle, Since: e.last.UTC().Truncate(time.Second)}
		if slugName.MatchString(e.c.meta.AgentType) {
			s.Type = e.c.meta.AgentType
		}
		if p := "agent-" + e.c.meta.Parent; e.c.meta.Parent != "" && subFile.MatchString(p+".meta.json") {
			s.Parent = p
		}
		if e.c.meta.Finished || now.Sub(e.last) > subSilence {
			s.Done = true
			if s.Parent == "" {
				finished++
			}
			done = append(done, s)
			continue
		}
		if !e.c.read || !e.c.bodyAt.Equal(e.last) {
			if f, err := os.Open(e.base + ".jsonl"); err == nil {
				e.c.tr = parseTail(f, 128<<10, true)
				f.Close()
			}
			e.c.read, e.c.bodyAt = true, e.last
			subCache.Store(e.base, e.c)
		}
		s.State, s.Since = Thinking, e.metaAt.UTC().Truncate(time.Second)
		if p := e.c.tr.pending; p != nil {
			s.State, s.Tool = Working, p.name
			if isDelegation(p.name) {
				s.State = Delegating
			}
		}
		subs = append(subs, s)
	}
	newest := func(a, b Sub) int { return b.Since.Compare(a.Since) }
	slices.SortStableFunc(subs, newest)
	slices.SortStableFunc(done, newest)
	return append(subs, done[:min(len(done), maxSubsDone)]...), finished
}

// liveClaude lists the live Claude Code sessions.
func liveClaude(opts Options) (out []sessionFile) {
	entries, _ := os.ReadDir(filepath.Join(opts.ClaudeDir, "sessions"))
	for _, e := range entries {
		if e.IsDir() || !sessionName.MatchString(e.Name()) {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(opts.ClaudeDir, "sessions", e.Name()))
		var sf sessionFile
		if err == nil && json.Unmarshal(raw, &sf) == nil && sf.PID != 0 && sf.SessionID != "" && alive(opts.ProcDir, sf.PID, sf.ProcStart) {
			out = append(out, sf)
		}
	}
	return out
}

// FindSubagent returns the transcript of a subagent of a live session.
func FindSubagent(opts Options, id string) (transcript string, ok bool) {
	opts.defaults()
	if !subFile.MatchString(id + ".meta.json") {
		return "", false
	}
	for _, sf := range liveClaude(opts) {
		p := transcriptPath(opts, sf)
		if p == "" {
			continue
		}
		p = filepath.Join(strings.TrimSuffix(p, ".jsonl"), "subagents", id+".jsonl")
		if st, err := os.Stat(p); err == nil && st.Mode().IsRegular() {
			return p, true
		}
	}
	return "", false
}

// linkParents finds the sessions started by another one, for example by a
// "claude -p" in its shell: its process is an ancestor of theirs.
func linkParents(opts Options, agents []Agent) {
	owner := map[int]string{}
	for _, a := range agents {
		if _, two := owner[a.PID]; two {
			owner[a.PID] = "" // one server for several sessions: nobody's child
		} else {
			owner[a.PID] = a.SessionID
		}
	}
	for i := range agents {
		pid := agents[i].PID
		if pid <= 1 {
			continue
		}
		for hops := 0; hops < 16; hops++ {
			if pid = ParentPID(opts, pid); pid <= 1 {
				break
			}
			if sid := owner[pid]; sid != "" && sid != agents[i].SessionID {
				agents[i].Parent = sid
				break
			}
		}
	}
}
