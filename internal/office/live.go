package office

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// Event is one thing that happened in a launched swarm. The village page
// plays them, live or again later. Words, plans and tasks come from the
// board; the rest (who is awake, reads, writes, thinks) from the
// transcripts of the members, which Claude Code writes as it goes. Their
// reasoning is there as a summary, because the engine asks for it
// (showThinkingSummaries); without it, only that they think.
type Event struct {
	ID    string    `json:"id"`
	T     int64     `json:"t"` // ms
	Kind  string    `json:"k"` // see the constants
	Who   string    `json:"q,omitempty"`
	To    string    `json:"a,omitempty"`
	Text  string    `json:"x,omitempty"`
	N     int       `json:"n,omitempty"` // proposal or task
	Yes   bool      `json:"o,omitempty"`
	End   bool      `json:"fin,omitempty"`
	Tone  string    `json:"ton,omitempty"` // or the mood
	About string    `json:"envers,omitempty"`
	Tasks []NewTask `json:"taches,omitempty"`
}

const (
	evWake    = "reveil"
	evReason  = "reflechit"
	evThought = "pense"
	evNote    = "note" // what it says at the end of its turn
	evTool    = "outil"
	evSay     = "dit"
	evPropose = "propose"
	evVote    = "vote"
	evSettle  = "issue"
	evTake    = "prend"
	evDone    = "finit"
	evClose   = "ferme"
)

// feed reads the transcript of one member, only what is new each time.
type feed struct {
	mu     sync.Mutex
	path   string
	off    int64
	calls  map[string]call
	events []Event
	looked time.Time
}

type call struct {
	name string
	in   Request
}

const officeTool = "mcp__clawd-office__"

func (f *feed) read(home, sid, name string) []Event {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.path == "" {
		if time.Since(f.looked) < 2*time.Second {
			return nil
		}
		f.looked = time.Now()
		l, _ := filepath.Glob(filepath.Join(home, "projects", "*", sid+".jsonl"))
		if len(l) == 0 {
			return nil
		}
		f.path, f.calls = l[0], map[string]call{}
	}
	h, err := os.Open(f.path)
	if err != nil {
		return f.events
	}
	defer h.Close()
	if st, err := h.Stat(); err != nil || st.Size() <= f.off {
		return f.events
	}
	h.Seek(f.off, io.SeekStart)
	in := bufio.NewReaderSize(h, 1<<16)
	for {
		l, err := in.ReadBytes('\n')
		if err != nil { // the rest of the line comes later
			return f.events
		}
		f.off += int64(len(l))
		f.line(l, name)
	}
}

func (f *feed) line(l []byte, name string) {
	// Most lines are not for us, and some are big.
	if !bytes.Contains(l, []byte(`"type":"user"`)) && !bytes.Contains(l, []byte(`"type":"assistant"`)) {
		return
	}
	var r struct {
		Type    string    `json:"type"`
		UUID    string    `json:"uuid"`
		Time    time.Time `json:"timestamp"`
		Side    bool      `json:"isSidechain"`
		Meta    bool      `json:"isMeta"`
		Message struct {
			Content json.RawMessage `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal(l, &r) != nil || r.Side || r.Meta || r.Type != "user" && r.Type != "assistant" {
		return
	}
	add := func(i int, e Event) {
		e.ID, e.T, e.Who = fmt.Sprint(r.UUID, ".", i), r.Time.UnixMilli(), name
		f.events = append(f.events, e)
	}
	var text string
	if json.Unmarshal(r.Message.Content, &text) == nil {
		if r.Type == "user" {
			add(0, Event{Kind: evWake})
		}
		return
	}
	var parts []struct {
		Type  string          `json:"type"`
		Text  string          `json:"text"`
		Think string          `json:"thinking"`
		ID    string          `json:"id"`
		Name  string          `json:"name"`
		Input json.RawMessage `json:"input"`
		For   string          `json:"tool_use_id"`
		Bad   bool            `json:"is_error"`
	}
	if json.Unmarshal(r.Message.Content, &parts) != nil {
		return
	}
	for i, p := range parts {
		switch p.Type {
		case "thinking":
			add(i, Event{Kind: evReason, Text: strings.TrimSpace(p.Think)})
		case "text":
			if r.Type == "user" {
				add(i, Event{Kind: evWake})
			} else if t := strings.TrimSpace(p.Text); t != "" {
				add(i, Event{Kind: evNote, Text: short(t, 4000)})
			}
		case "tool_use":
			if n, ok := strings.CutPrefix(p.Name, officeTool); ok {
				c := call{name: n}
				json.Unmarshal(p.Input, &c.in)
				f.calls[p.ID] = c
				if n == "lire" || n == "essaim_voir" {
					add(i, Event{Kind: evTool, Tone: "ecoute", Text: map[string]string{"lire": "écoute les autres", "essaim_voir": "regarde où en est l'essaim"}[n]})
				}
				continue
			}
			tone, t := gesture(p.Name, p.Input)
			add(i, Event{Kind: evTool, Tone: tone, Text: t})
		case "tool_result":
			c, ok := f.calls[p.For]
			delete(f.calls, p.For)
			if !ok || p.Bad { // refused: it did not happen
				continue
			}
			switch c.name {
			case "penser":
				add(i, Event{Kind: evThought, Text: short(c.in.Text, 4000), Tone: c.in.Mood})
			case "essaim_voter":
				if c.in.Yes != nil {
					add(i, Event{Kind: evVote, N: c.in.Vote, Yes: *c.in.Yes, Text: short(c.in.Text, 4000)})
				}
			}
		}
	}
}

// gesture says what a tool call looks like from outside.
func gesture(name string, input json.RawMessage) (kind, text string) {
	var in struct {
		File    string `json:"file_path"`
		Path    string `json:"path"`
		Pattern string `json:"pattern"`
		Query   string `json:"query"`
		URL     string `json:"url"`
		Desc    string `json:"description"`
		Command string `json:"command"`
	}
	json.Unmarshal(input, &in)
	base := ""
	if in.File != "" {
		base = filepath.Base(in.File)
	}
	switch name {
	case "Read":
		return "lit", "lit " + base
	case "Write":
		return "ecrit", "écrit " + base
	case "Edit", "NotebookEdit":
		return "ecrit", "corrige " + base
	case "Glob", "Grep":
		return "cherche", "cherche " + short(in.Pattern, 60)
	case "WebSearch":
		return "web", "cherche sur le web : " + short(in.Query, 80)
	case "WebFetch":
		u, _, _ := strings.Cut(strings.TrimPrefix(strings.TrimPrefix(in.URL, "https://"), "http://"), "/")
		return "web", "visite " + short(u, 60)
	case "Bash":
		if in.Desc == "" {
			in.Desc = in.Command
		}
		return "commande", short(in.Desc, 90)
	}
	return "outil", short(name, 40)
}

// history is all that happened in a swarm, in order. s.mu is not held.
func (s *Service) history(sw *Swarm) []Event {
	s.mu.Lock()
	var out []Event
	ms := func(t time.Time) int64 { return t.UnixMilli() }
	peers := append([]*Peer{}, sw.Auto.Peers...)
	feeds := make([]*feed, len(peers))
	if s.feeds == nil {
		s.feeds = map[string]*feed{}
	}
	for i, p := range peers {
		if s.feeds[p.SID] == nil {
			s.feeds[p.SID] = &feed{}
		}
		feeds[i] = s.feeds[p.SID]
	}
	for _, m := range s.st.Messages {
		if m.To == "essaim:"+sw.Name || sw.Members[m.From] != "" && sw.Members[m.To] != "" {
			e := Event{ID: "m." + m.ID, T: ms(m.Created), Kind: evSay, Who: sw.Members[m.From], Text: m.Text, Tone: m.Tone, About: m.About}
			if n := sw.Members[m.To]; n != "" {
				e.To = n
			}
			out = append(out, e)
		}
	}
	type key struct {
		n   int
		who string
	}
	own := map[key]Event{} // the last vote of each, as the board has it: it comes
	// first, the transcript follows, with those it changed since
	for _, p := range sw.Proposals {
		out = append(out, Event{ID: fmt.Sprint("p.", p.ID), T: ms(p.Created), Kind: evPropose, Who: p.ByName, N: p.ID, Text: p.Text, End: p.End, Tasks: p.Tasks})
		last := p.Created
		for k, v := range p.Votes {
			at := v.At
			if at.IsZero() {
				at = p.Created
			}
			if at.After(last) {
				last = at
			}
			if k != p.By {
				own[key{p.ID, v.Name}] = Event{T: ms(at), Kind: evVote, Who: v.Name, N: p.ID, Yes: v.Yes, Text: v.Why}
			}
		}
		if p.Status != "" {
			at := p.Settled
			if at.IsZero() {
				at = last
			}
			out = append(out, Event{ID: fmt.Sprint("s.", p.ID), T: ms(at) + 1, Kind: evSettle, N: p.ID, Text: p.Status, Yes: p.Status == "adoptée", End: p.End})
		}
	}
	for _, t := range sw.Tasks {
		if !t.Taken.IsZero() {
			out = append(out, Event{ID: fmt.Sprint("t.", t.ID, ".", ms(t.Taken)), T: ms(t.Taken), Kind: evTake, Who: t.ByName, N: t.ID, Text: t.Text})
		}
		if !t.Done.IsZero() {
			out = append(out, Event{ID: fmt.Sprint("d.", t.ID), T: ms(t.Done), Kind: evDone, Who: t.ByName, N: t.ID, Text: t.Result})
		}
	}
	if !sw.Closed.IsZero() {
		out = append(out, Event{ID: "f", T: ms(sw.Closed) + 2, Kind: evClose, Yes: !sw.stopped()})
	}
	s.mu.Unlock()

	lastVote := map[int]int64{}
	voteID := func(e Event, k int) string { return fmt.Sprint("v.", e.N, ".", e.Who, ".", k) }
	for i, p := range peers {
		nth := map[int]int{}
		for _, e := range feeds[i].read(s.Claude, p.SID, p.Name) {
			if e.Kind == evVote {
				e.ID = voteID(e, nth[e.N])
				nth[e.N]++
				lastVote[e.N] = max(lastVote[e.N], e.T)
				if k := (key{e.N, e.Who}); own[k].T <= e.T {
					delete(own, k)
				}
			}
			out = append(out, e)
		}
		for k, e := range own {
			if k.who == p.Name {
				e.ID = voteID(e, nth[k.n])
				lastVote[k.n] = max(lastVote[k.n], e.T)
				out = append(out, e)
			}
		}
	}
	for i := range out { // a result never shows before the vote that made it
		if out[i].Kind == evSettle && out[i].Text != "remplacée" {
			out[i].T = max(out[i].T, lastVote[out[i].N]+1)
		}
		if out[i].Kind == evClose {
			for _, t := range lastVote {
				out[i].T = max(out[i].T, t+2)
			}
		}
	}
	slices.SortStableFunc(out, func(a, b Event) int { return int(a.T - b.T) })
	return out
}

// live streams a swarm: its state when it changes, and its events.
func (s *Service) live(w http.ResponseWriter, r *http.Request, sw *Swarm) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "no streaming", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	push := func(name string, v any) bool {
		b, _ := json.Marshal(v)
		_, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", name, b)
		fl.Flush()
		return err == nil
	}
	sent, was, first := map[string]bool{}, "", true
	ping := time.Now()
	t := time.NewTicker(600 * time.Millisecond)
	defer t.Stop()
	for {
		s.mu.Lock()
		a := sw.Auto
		type peer struct {
			Name  string `json:"nom"`
			Angle string `json:"angle"`
			SID   string `json:"sid"`
			Turns int    `json:"tours"`
			Awake bool   `json:"eveille"`
		}
		peers := []peer{}
		for _, p := range a.Peers {
			peers = append(peers, peer{p.Name, p.Angle, p.SID, p.Turns, p.Running && sw.Closed.IsZero()})
		}
		tasks := []map[string]any{}
		for _, t := range sw.Tasks {
			tasks = append(tasks, map[string]any{"n": t.ID, "texte": t.Text, "apres": t.After})
		}
		st := map[string]any{"nom": sw.Name, "but": sw.Goal, "debut": sw.Created.UnixMilli(), "membres": peers, "taches": tasks, "machine": a.Machine,
			"modele": a.Model, "tours": a.Turns, "max": a.Max, "cout": a.Cost, "pause": a.Paused, "attente": a.Why, "dossier": a.Dir,
			"fini": !sw.Closed.IsZero(), "perdu": sw.Closed.IsZero() && !a.Paused && time.Since(a.Beat) > time.Minute}
		s.mu.Unlock()
		if b, _ := json.Marshal(st); string(b) != was {
			was = string(b)
			if !push("etat", st) {
				return
			}
		}
		more := []Event{}
		for _, e := range s.history(sw) {
			if !sent[e.ID] {
				sent[e.ID] = true
				more = append(more, e)
			}
		}
		if len(more) > 0 || first {
			first = false
			if !push("suite", more) {
				return
			}
		}
		if time.Since(ping) > 10*time.Second {
			ping = time.Now()
			if _, err := io.WriteString(w, ": ping\n\n"); err != nil {
				return
			}
			fl.Flush()
		}
		select {
		case <-r.Context().Done():
			return
		case <-t.C:
		}
	}
}
