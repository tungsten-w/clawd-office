package talk

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

// The agents that are gone, and their way back:
//
//	GET  /talk/former                 []Former, the last one gone first
//	GET  /talk/former/{sid}/history   {"former","work"}: what it did
//	POST /talk/former/{sid}/rehire    {"prompt","trust"} -> {"session_id","tmux"}:
//	                                  the same conversation goes on in a new
//	                                  terminal, followed as in launch.go
//
// The programs keep the conversations. Only who was fired, and when, is
// written here: former.json, next to the token.

// Former is an agent whose session is over.
type Former struct {
	claudestate.Past
	Fired *time.Time `json:"fired,omitempty"` // nil: it left by itself
	Name  string     `json:"name,omitempty"`  // of a swarm member
	Swarm string     `json:"swarm,omitempty"`
	Angle string     `json:"angle,omitempty"`
	// Why it cannot come back, "" when it can.
	Why string `json:"why,omitempty"`
	// Asks: it only comes back with a first request.
	Asks bool `json:"asks,omitempty"`
}

// Dismissed is a member fired from a swarm, whose session ended with its turn.
type Dismissed struct {
	SessionID, Name, Angle, Swarm string
	Fired                         time.Time
}

type leaving struct {
	Fired time.Time `json:"fired,omitzero"`
	Back  time.Time `json:"back,omitzero"` // rehired since
	Title string    `json:"title,omitempty"`
	// Moved to another machine, or from one: then the folder it has here.
	MovedTo string `json:"moved_to,omitempty"`
	Cwd     string `json:"cwd,omitempty"`
}

const (
	formerMax  = 60 // sessions listed for each program
	leavingMax = 500
)

// SeatPrefix marks a Codex member of a swarm by its seat: only the machine
// where it worked knows its thread.
const SeatPrefix = "seat-"

type formerBook struct {
	mu       sync.Mutex // former.json
	starting sync.Mutex
	coming   map[string]string // session -> tmux session it comes back in
}

func (s *Service) formerPath() string {
	return filepath.Join(filepath.Dir(s.TokenPath), "former.json")
}

// leavings reads who was fired. s.former.mu is held.
func (s *Service) leavings() (map[string]leaving, error) {
	out := map[string]leaving{}
	b, err := os.ReadFile(s.formerPath())
	if os.IsNotExist(err) {
		return out, nil
	}
	if err == nil {
		err = json.Unmarshal(b, &out)
	}
	return out, err
}

func (s *Service) noteLeaving(sid string, change func(*leaving)) {
	s.former.mu.Lock()
	defer s.former.mu.Unlock()
	all, err := s.leavings()
	if err != nil { // do not write over what cannot be read
		log.Printf("former agents: %v", err)
		return
	}
	l := all[sid]
	change(&l)
	all[sid] = l
	for len(all) > leavingMax {
		old := ""
		for id, x := range all {
			if old == "" || x.Fired.Before(all[old].Fired) {
				old = id
			}
		}
		delete(all, old)
	}
	b, _ := json.MarshalIndent(all, "", " ")
	tmp := s.formerPath() + ".tmp"
	if err = os.WriteFile(tmp, b, 0o600); err == nil {
		err = os.Rename(tmp, s.formerPath())
	}
	if err != nil {
		log.Printf("former agents: %v", err)
	}
}

func (s *Service) dismissed() map[string]Dismissed {
	out := map[string]Dismissed{}
	if s.Dismissed != nil {
		for _, d := range s.Dismissed() {
			out[d.SessionID] = d
		}
	}
	return out
}

func (s *Service) asFormer(p claudestate.Past, l leaving, d Dismissed) Former {
	if l.Cwd != "" {
		p.Cwd, p.Moved = l.Cwd, true
	}
	f := Former{Past: p, Name: d.Name, Swarm: d.Swarm, Angle: d.Angle, Asks: p.Agent == "codex"}
	if f.Title == "" {
		f.Title = l.Title
	}
	at := l.Fired
	if d.Fired.After(at) {
		at = d.Fired
	}
	if at.After(l.Back) {
		f.Fired = &at
	}
	if l.MovedTo != "" {
		f.Why = "it moved to " + l.MovedTo + ", and goes on there"
	} else if st, err := os.Stat(p.Cwd); err != nil || !st.IsDir() {
		f.Why = "its folder is gone: " + p.Cwd
	} else if p.Held && p.Agent == "codex" {
		f.Why = "Codex still has this conversation open: close its terminal first"
	} else if p.Held {
		f.Why = "it is still at work, without a terminal"
	}
	return f
}

func (f Former) gone() time.Time {
	if f.Fired != nil {
		return *f.Fired
	}
	return f.Last
}

// WarmFormer reads the past sessions, so that the first list does not wait.
func (s *Service) WarmFormer() {
	if ReadToken(s.TokenPath) != "" {
		claudestate.PastSessions(s.Opts, formerMax, func(claudestate.Past) bool { return true })
	}
}

func (s *Service) formerList(w http.ResponseWriter, r *http.Request) {
	s.former.mu.Lock()
	left, err := s.leavings()
	s.former.mu.Unlock()
	if err != nil {
		log.Printf("former agents: %v", err)
	}
	swarm, seen, out := s.dismissed(), map[string]bool{}, []Former{}
	// Sessions in a temporary folder are tests; if fired, they are added below.
	keep := func(p claudestate.Past) bool { return !strings.HasPrefix(p.Cwd, os.TempDir()+"/") }
	for _, p := range claudestate.PastSessions(s.Opts, formerMax, keep) {
		seen[p.SessionID] = true
		if left[p.SessionID].MovedTo != "" {
			continue // it is not gone: it lives elsewhere
		}
		out = append(out, s.asFormer(p, left[p.SessionID], swarm[p.SessionID]))
	}
	// The fired ones that are too old for the list, or that it leaves out.
	ids := []string{}
	for id, l := range left {
		if l.Fired.After(l.Back) && l.MovedTo == "" {
			ids = append(ids, id)
		}
	}
	for id := range swarm {
		ids = append(ids, id)
	}
	live := map[string]bool{}
	for _, id := range claudestate.SessionPIDs(s.Opts) {
		live[id] = true
	}
	for _, id := range ids {
		if seen[id] || live[id] || left[id].MovedTo != "" {
			continue
		}
		seen[id] = true
		if p, ok := claudestate.FindPast(s.Opts, id); ok {
			out = append(out, s.asFormer(p, left[id], swarm[id]))
		}
	}
	slices.SortStableFunc(out, func(a, b Former) int { return b.gone().Compare(a.gone()) })
	writeJSON(w, out)
}

func (s *Service) formerOne(w http.ResponseWriter, r *http.Request) (Former, bool) {
	sid := r.PathValue("sid")
	if !sidRe.MatchString(sid) {
		http.Error(w, "bad session id", http.StatusBadRequest)
		return Former{}, false
	}
	if seat, ok := strings.CutPrefix(sid, SeatPrefix); ok {
		b, _ := os.ReadFile(filepath.Join(s.Opts.SeatsDir, seat+".thread"))
		thread, _, _ := strings.Cut(strings.TrimSpace(string(b)), " ")
		sid = "codex-" + thread
	}
	p, ok := claudestate.FindPast(s.Opts, sid)
	if !ok {
		http.Error(w, "nothing is left of this session on this machine", http.StatusNotFound)
		return Former{}, false
	}
	s.former.mu.Lock()
	left, _ := s.leavings()
	s.former.mu.Unlock()
	return s.asFormer(p, left[sid], s.dismissed()[sid]), true
}

func (s *Service) formerHistory(w http.ResponseWriter, r *http.Request) {
	if f, ok := s.formerOne(w, r); ok {
		writeJSON(w, map[string]any{"former": f, "work": claudestate.WorkOf(s.Opts, f.Past)})
	}
}

func (s *Service) rehire(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Prompt string
		Trust  bool
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&req) != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	f, ok := s.formerOne(w, r)
	if !ok {
		return
	}
	sid, prompt := f.SessionID, strings.TrimSpace(cleanText(req.Prompt))
	bin := s.program(r.Context(), f.Agent)
	if bin == "" && (f.Agent == "qwen4" || f.Agent == "unsensored") { // its model may be started by hand
		f.Agent = "opencode"
		bin = s.program(r.Context(), f.Agent)
	}
	if _, live := claudestate.FindSession(s.Opts, sid); live {
		http.Error(w, "this agent is already here", http.StatusConflict)
		return
	}
	switch {
	case f.Why != "":
		http.Error(w, f.Why, http.StatusConflict)
		return
	case bin == "":
		http.Error(w, f.Agent+" is not installed on this machine", http.StatusConflict)
		return
	case f.Asks && prompt == "":
		http.Error(w, "Codex needs a first request", http.StatusBadRequest)
		return
	}
	// One at a time: the same conversation must never run twice.
	s.former.starting.Lock()
	defer s.former.starting.Unlock()
	if _, live := claudestate.FindSession(s.Opts, sid); live {
		http.Error(w, "this agent is already here", http.StatusConflict)
		return
	}
	if name := s.former.coming[sid]; name != "" {
		if st, _, _ := s.starting(r.Context(), name, nil); st.State == "trust" || st.State == "starting" || st.State == "ready" && st.SessionID == sid {
			http.Error(w, "this agent is already on its way back", http.StatusConflict)
			return
		}
	}
	_, hex := newID(f.Agent)
	name := f.Agent + "-" + hex
	before, cmd := resume(f.Past, bin, prompt, req.Trust)
	if s.former.coming == nil {
		s.former.coming = map[string]string{}
	}
	// Noted first, and not given up with the request: on a slow disk, tmux can
	// open the session after we stopped waiting for its answer.
	s.former.coming[sid] = name
	if err := s.open(context.WithoutCancel(r.Context()), name, f.Cwd, startScript(before, cmd, f.Cwd, false)); err != nil {
		http.Error(w, "tmux: "+err.Error(), http.StatusBadGateway)
		return
	}
	go s.noteBack(sid, name)
	if req.Trust {
		go s.trustWhenAsked(name)
	}
	if f.Seat {
		sid = "" // it goes on in a copy, with an id of its own
	}
	writeJSON(w, map[string]string{"session_id": sid, "tmux": name})
}

// noteBack writes that an agent is back once it is: a start can fail.
func (s *Service) noteBack(sid, name string) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	for ctx.Err() == nil {
		time.Sleep(time.Second)
		switch st, _, _ := s.starting(ctx, name, nil); st.State {
		case "ready":
			s.noteLeaving(sid, func(l *leaving) { l.Back = time.Now() })
			return
		case "failed", "gone":
			return
		}
	}
}

// resume is how each program takes a conversation up again.
func resume(p claudestate.Past, bin, prompt string, trust bool) (before [][]string, cmd []string) {
	switch p.Agent {
	case "codex":
		verb := "resume"
		if p.Seat {
			verb = "fork" // the office does not show the threads of the swarms
		}
		cmd = append(command(Launch{Agent: "codex", Trust: trust}, bin, "", p.Cwd, ""), verb)
		if p.Moved { // else it asks which of its two folders
			cmd = append(cmd, "-C", p.Cwd)
		}
		cmd = append(cmd, strings.TrimPrefix(p.SessionID, "codex-"))
	case "opencode":
		if prompt != "" { // else it would stay in the box, see prepare
			b, _ := json.Marshal(map[string]string{"text": prompt})
			before = [][]string{{bin, "api", "POST", "/api/session/" + p.SessionID + "/prompt", "-d", string(b)}}
		}
		return before, []string{bin, "--session", p.SessionID}
	case "qwen4", "unsensored":
		return nil, command(Launch{Agent: p.Agent}, bin, p.SessionID, p.Cwd, prompt)
	case "agy":
		return nil, append([]string{bin, "--conversation", p.SessionID[len("agy-"):]}, command(Launch{Agent: "agy"}, bin, "", p.Cwd, prompt)[1:]...)
	default:
		cmd = []string{bin, "--resume", p.SessionID}
	}
	if prompt != "" {
		cmd = append(cmd, "--", prompt)
	}
	return nil, cmd
}
