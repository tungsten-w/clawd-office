// Package office is where the agents of the mesh meet: a board of who does
// what, messages between agents, and swarms, groups that share a goal and a
// list of tasks. It runs on the web server; the agents reach it through the
// MCP server of "clawd-office mcp" (see cmd/clawd-office/mcp.go), whatever machine
// they run on.
//
// What an agent writes never reaches another one as if the user had typed
// it: only a notice is typed in the session, and the content is read with a
// tool, marked as coming from an agent.
package office

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/mesh"
)

const (
	maxText   = 4000 // bytes of a message
	maxLine   = 300  // of a task or an announce
	maxMsgs   = 1500
	maxTasks  = 100 // in a swarm
	maxSwarms = 50
	keep      = 7 * 24 * time.Hour
	// Two agents answering each other would never stop.
	perPair   = 12 // direct messages an hour from one agent to another
	perSender = 40 // messages an hour
	goneAfter = 2 * time.Minute
)

// Work is what one agent is doing.
type Work struct {
	Text  string    `json:"text"`            // said by the agent
	Asked string    `json:"asked,omitempty"` // or the beginning of the last request of the user
	Files []string  `json:"files,omitempty"`
	Since time.Time `json:"since"`
	Shown string    `json:"shown,omitempty"` // what this agent was last told about the others
	Mind  *Thought  `json:"mind,omitempty"`
}

// Thought is what an agent chooses to say of its state of mind.
type Thought struct {
	Text string    `json:"text"`
	Mood string    `json:"mood,omitempty"`
	At   time.Time `json:"at"`
}

// Message goes from an agent (or the user, From "") to an agent, a swarm, a
// project or everybody.
type Message struct {
	ID        string    `json:"id"`
	From      string    `json:"from,omitempty"` // machine/session
	FromName  string    `json:"from_name"`
	To        string    `json:"to"` // machine/session, "essaim:x", "projet:x", "tous" or toUser
	ToName    string    `json:"to_name"`
	Text      string    `json:"text"`
	Tone      string    `json:"tone,omitempty"`  // accord, objection, question, idee
	About     string    `json:"about,omitempty"` // the name of whoever it answers
	Created   time.Time `json:"created"`
	For       []string  `json:"for"` // who gets it, fixed when it is sent
	Read      []string  `json:"read,omitempty"`
	Objection int       `json:"objection,omitempty"` // copy of an entry of the register: wakes nobody
}

// Task of a swarm. It is free, taken by one agent, or done.
type Task struct {
	ID     int       `json:"id"`
	Text   string    `json:"text"`
	After  []int     `json:"after,omitempty"` // tasks to finish first
	By     string    `json:"by,omitempty"`
	ByName string    `json:"by_name,omitempty"`
	Taken  time.Time `json:"taken,omitzero"`
	Done   time.Time `json:"done,omitzero"`
	Result string    `json:"result,omitempty"`
	Tries  int       `json:"tries,omitempty"` // turns given to who holds it
	Plan   int       `json:"plan,omitempty"`  // the proposal it comes from
}

// Swarm is a group of agents with a goal.
type Swarm struct {
	Name     string            `json:"name"`
	Goal     string            `json:"goal"`
	Lead     string            `json:"lead"`
	LeadName string            `json:"lead_name"`
	Members  map[string]string `json:"members"` // key -> name
	Tasks    []*Task           `json:"tasks"`
	Created  time.Time         `json:"created"`
	Closed   time.Time         `json:"closed,omitzero"`
	// Launched by the user: equal members, run by "clawd-office essaim-moteur".
	Auto      *Auto       `json:"auto,omitempty"`
	Proposals []*Proposal `json:"proposals,omitempty"`
}

type state struct {
	Works    map[string]*Work `json:"works"`
	Messages []*Message       `json:"messages"`
	Swarms   []*Swarm         `json:"swarms"`
	Careers  []*Career        `json:"careers,omitempty"`  // of the members of the launched swarms
	Troubles []*Trouble       `json:"troubles,omitempty"` // of the harness
}

// Service is the meeting place.
type Service struct {
	View   func() mesh.View
	Notify func(id, machine, sid, text string) // types a notice in a session
	Claude string                              // ~/.claude, where the transcripts of the members are
	Seats  string                              // where the engine writes those of the members that are not Claude
	Models func() []SeatModel                  // Codex and OpenCode here; nil: only Claude
	// HasClaude: Claude Code is installed here; nil: yes.
	HasClaude func() bool
	Launch    func(swarm string) error // starts the engine of a swarm, nil: cannot
	// Talk asks a /talk route of a machine, this one included (desk.go).
	Talk func(machine, path string, body []byte) (code int, text string)
	// To run swarms on the other machines (remote.go); Locate nil: only here.
	Locate func(machine string) (addr string, self, ok bool)
	Token  func() string // shared by all the machines
	Base   string        // the address of this office, for their engines
	Path   string        // board.json, "" keeps it in memory

	moves moves // sessions on their way to another machine

	now     func() time.Time
	born    time.Time
	mu      sync.Mutex
	st      state
	missing map[string]time.Time
	waiting map[string]int                  // asking right now: needs no notice
	noticed map[string]bool                 // told about messages it has not read yet
	changed chan struct{}                   // closed at each change
	feeds   map[string]*feed                // transcripts of the members, by session
	engines map[string]map[string]*engineAt // of the swarms, by id then machine
	shares  map[string]*share               // shared folders, by swarm id
	pulls   map[string]*pull                // swarms of other machines, by id
	onAir   map[string]onAir                // members that OnAir shows, by session

	past       map[string]*archived // the archive, by id (archive.go)
	unarchived string               // the last swarm it could not write, and why
}

// New loads the board.
func New(view func() mesh.View, notify func(id, machine, sid, text string), path string) *Service {
	s := &Service{View: view, Notify: notify, Path: path, now: time.Now, born: time.Now(), missing: map[string]time.Time{}, noticed: map[string]bool{}, waiting: map[string]int{}, changed: make(chan struct{}), past: map[string]*archived{}}
	if b, err := os.ReadFile(path); err == nil && json.Unmarshal(b, &s.st) != nil {
		s.st = state{}
		os.Rename(path, path+".bad")
	}
	if s.st.Works == nil {
		s.st.Works = map[string]*Work{}
	}
	if path != "" {
		s.loadArchive()
		s.forget(s.now())
	}
	return s
}

// save writes the board and wakes whoever waits. s.mu is held.
func (s *Service) save() error {
	now := s.now()
	for len(s.st.Messages) > maxMsgs || len(s.st.Messages) > 0 && now.Sub(s.st.Messages[0].Created) > keep {
		s.st.Messages = s.st.Messages[1:]
	}
	for k, w := range s.st.Works {
		if now.Sub(w.Since) > keep {
			delete(s.st.Works, k)
		}
	}
	s.forget(now)
	close(s.changed)
	s.changed = make(chan struct{})
	if s.Path == "" {
		return nil
	}
	b, err := json.Marshal(s.st)
	if err != nil {
		return err
	}
	tmp := s.Path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.Path)
}

// Agent is a live session as the others see it.
type Agent struct {
	Provider     string `json:"provider,omitempty"`
	limited      bool
	Key          string            `json:"key"`
	Name         string            `json:"name"`
	Machine      string            `json:"machine"`
	Project      string            `json:"project"`
	State        claudestate.State `json:"state"`
	Tool         string            `json:"tool,omitempty"`
	File         string            `json:"file,omitempty"`
	pid          int
	appServerPID int
	sid          string
	swarm        string // it is a member of this launched swarm
	away         bool   // between two turns: no process
}

// agents lists the live sessions, and the members of the launched swarms
// whether they are speaking or not, with names that are all different.
// s.mu is held.
func (s *Service) agents() []Agent {
	member, seenMember := map[string]Agent{}, map[string]bool{}
	for _, w := range s.st.Swarms {
		if w.Auto == nil || !w.Closed.IsZero() {
			continue
		}
		for _, p := range w.Auto.Peers {
			machine, sid, _ := strings.Cut(p.Key, "/")
			member[p.Key] = Agent{Provider: p.Provider, Key: p.Key, Name: p.Name, Machine: machine, Project: w.Name, State: claudestate.Sleeping, sid: sid, swarm: w.Name, away: true}
		}
	}
	var out []Agent
	seen := map[string]int{}
	for _, m := range s.View().Machines {
		if !m.Online {
			continue
		}
		for _, a := range m.Agents {
			n := a.Label.Name
			if n == "" {
				n = a.Name
			}
			if n == "" {
				n = a.Project
			}
			if p, ok := member[m.Name+"/"+a.SessionID]; ok {
				p.Provider, p.appServerPID, p.limited = a.Provider, a.AppServerPID, a.Limited
				p.State, p.pid, p.away, seenMember[p.Key] = a.State, a.PID, false, true
				out = append(out, p)
				continue
			}
			out = append(out, Agent{Provider: a.Provider, limited: a.Limited, Key: m.Name + "/" + a.SessionID, Name: n, Machine: m.Name, Project: a.Project, State: a.State, Tool: a.Tool, File: a.File, pid: a.PID, appServerPID: a.AppServerPID, sid: a.SessionID})
			seen[strings.ToLower(n)]++
		}
	}
	for k, p := range member {
		if !seenMember[k] {
			out = append(out, p)
		}
	}
	for i, a := range out {
		if a.swarm == "" && seen[strings.ToLower(a.Name)] > 1 {
			id := a.sid[:min(4, len(a.sid))]
			if a.Provider == "codex" || a.Provider == "opencode" { // theirs all begin the same
				id = a.sid[max(0, len(a.sid)-6):]
			}
			out[i].Name = a.Name + "-" + id
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func short(t string, n int) string {
	t = strings.Join(strings.Fields(t), " ")
	if r := []rune(t); len(r) > n {
		return strings.TrimSpace(string(r[:n-1])) + "…"
	}
	return t
}

func newID() string {
	b := make([]byte, 8)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// words that carry the subject of a line.
func words(t string) map[string]bool {
	out := map[string]bool{}
	for _, w := range strings.FieldsFunc(strings.ToLower(t), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }) {
		if r := []rune(w); len(r) >= 4 && !common[w] {
			out[string(r[:min(len(r), 6)])] = true // teste, tester, testes: the same
		}
	}
	return out
}

var common = func() map[string]bool {
	m := map[string]bool{}
	for _, w := range strings.Fields(`dans avec pour mais plus moins tout tous toute toutes cette sont être etre avoir fait faire fais faut veux peux comme quand alors aussi bien encore même meme juste sans sous leur leurs nous vous elle elles donc puis parce chose truc maintenant super this that with from have make should would please then when what
		nouveau nouvelle projet fichier fichiers code ajoute ajouter corrige corriger regarde regarder modifie modifier page mettre mets`) {
		m[w] = true
	}
	return m
}()

func (w *Work) line() string {
	if w == nil {
		return ""
	}
	if w.Text != "" {
		return w.Text
	}
	return w.Asked
}

// clash says why two works may be the same, "" if they look apart.
func clash(a, b *Work, sameProject bool) string {
	if a == nil || b == nil {
		return ""
	}
	if sameProject {
		for _, f := range a.Files {
			for _, g := range b.Files {
				if f == g || strings.HasPrefix(f, strings.TrimSuffix(g, "/")+"/") || strings.HasPrefix(g, strings.TrimSuffix(f, "/")+"/") {
					return "same files: " + f
				}
			}
		}
	}
	x, y, n := words(a.line()), words(b.line()), 0
	for w := range x {
		if y[w] {
			n++
		}
	}
	if least := min(len(x), len(y)); n >= 2 && n*2 >= least || sameProject && n >= 1 && n == least {
		return "similar subject"
	}
	return ""
}

func active(a Agent) bool {
	return a.State != claudestate.Idle && a.State != claudestate.Sleeping
}

// whoLines describes the agents for an agent; me is marked.
func (s *Service) whoLines(me string, list []Agent) string {
	var b strings.Builder
	for _, a := range list {
		if a.away {
			continue
		}
		st := "available"
		if active(a) {
			st = "at work"
			if a.State == claudestate.Waiting {
				st = "waiting for the user"
			}
		}
		fmt.Fprintf(&b, "- %s (%s, project %s): %s", a.Name, a.Machine, a.Project, st)
		if a.Key == me {
			b.WriteString(", that is you")
		}
		if w := s.st.Works[a.Key]; w.line() != "" && (a.Key == me || a.swarm == "" || !s.sealedFor(a.Key)) {
			fmt.Fprintf(&b, " — %s", w.line())
			if len(w.Files) > 0 {
				fmt.Fprintf(&b, " [%s]", strings.Join(w.Files, ", "))
			}
		}
		b.WriteByte('\n')
	}
	return b.String()
}

func (s *Service) swarm(name string) *Swarm {
	for _, w := range s.st.Swarms {
		if strings.EqualFold(w.Name, name) && w.Closed.IsZero() {
			return w
		}
	}
	return nil
}

// follow keeps the board true to the agents that changed machine or name: a
// session that moved keeps its id, but its key starts with the machine.
func (s *Service) follow(list []Agent) (dirty bool) {
	live, at := map[string]bool{}, map[string]string{}
	for _, a := range list {
		live[a.Key] = true
		if _, twice := at[a.sid]; twice {
			at[a.sid] = "" // on two machines: nobody knows which one goes on
		} else {
			at[a.sid] = a.Key
		}
	}
	fix := func(key *string) {
		if _, sid, _ := strings.Cut(*key, "/"); sid != "" && !live[*key] && at[sid] != "" {
			*key, dirty = at[sid], true
		}
	}
	for k, w := range s.st.Works {
		if n := k; !live[k] {
			if fix(&n); n != k {
				delete(s.st.Works, k)
				if s.st.Works[n] == nil {
					s.st.Works[n] = w
				}
			}
		}
	}
	for _, m := range s.st.Messages {
		fix(&m.From)
		fix(&m.To)
		for i := range m.For {
			fix(&m.For[i])
		}
		for i := range m.Read {
			fix(&m.Read[i])
		}
	}
	for _, w := range s.st.Swarms {
		if w.Auto != nil || !w.Closed.IsZero() { // a launched one holds its members where they are
			continue
		}
		fix(&w.Lead)
		for _, t := range w.Tasks {
			fix(&t.By)
		}
		for k, name := range w.Members {
			if n := k; !live[k] {
				if fix(&n); n != k {
					delete(w.Members, k)
					w.Members[n] = name
				}
			}
		}
		for _, a := range list { // the name to write to is the one of today
			if old := w.Members[a.Key]; old == "" || old == a.Name || a.swarm != "" {
				continue
			}
			w.Members[a.Key], dirty = a.Name, true
		}
		if n := w.Members[w.Lead]; n != "" && n != w.LeadName {
			w.LeadName, dirty = n, true
		}
	}
	return dirty
}

// tend follows the agents that moved, and frees the tasks of those that left.
// s.mu is held.
func (s *Service) tend(list []Agent) (dirty bool) {
	dirty = s.follow(list)
	now, live := s.now(), map[string]bool{}
	for _, a := range list {
		live[a.Key] = true
		delete(s.missing, a.Key)
	}
	for _, w := range s.st.Swarms {
		if !w.Closed.IsZero() {
			continue
		}
		for _, t := range w.Tasks {
			if t.By == "" || !t.Done.IsZero() || live[t.By] {
				continue
			}
			if s.missing[t.By].IsZero() {
				s.missing[t.By] = now
			}
			if now.Sub(s.missing[t.By]) > goneAfter {
				t.By, t.ByName, t.Taken, dirty = "", "", time.Time{}, true
			}
		}
	}
	return dirty
}

func (w *Swarm) task(id int) *Task {
	for _, t := range w.Tasks {
		if t.ID == id {
			return t
		}
	}
	return nil
}

func (w *Swarm) ready(t *Task) bool {
	for _, id := range t.After {
		if d := w.task(id); d != nil && d.Done.IsZero() {
			return false
		}
	}
	return true
}

func (w *Swarm) describe() string {
	var b strings.Builder
	done := 0
	for _, t := range w.Tasks {
		if !t.Done.IsZero() {
			done++
		}
	}
	names := []string{}
	for _, n := range w.Members {
		names = append(names, n)
	}
	sort.Strings(names)
	lead := "Led by " + w.LeadName
	if w.Auto != nil {
		lead = "No boss, all equal"
	}
	fmt.Fprintf(&b, "Swarm “%s”: %s\n%s; members: %s; %d/%d tasks done.\n", w.Name, w.Goal, lead, strings.Join(names, ", "), done, len(w.Tasks))
	for _, t := range w.Tasks {
		st := "free"
		switch {
		case !t.Done.IsZero():
			st = "done by " + t.ByName
		case t.By != "":
			st = "taken by " + t.ByName
		case !w.ready(t):
			st = fmt.Sprint("waits for tasks ", strings.Trim(fmt.Sprint(t.After), "[]"))
		}
		fmt.Fprintf(&b, "%d. [%s] %s", t.ID, st, t.Text)
		if t.Result != "" {
			fmt.Fprintf(&b, "\n   Result: %s", t.Result)
		}
		b.WriteByte('\n')
	}
	for _, p := range w.Proposals {
		if p.Status == "" {
			b.WriteString(p.describe(w))
		}
	}
	return b.String()
}

// DefaultPath is board.json next to the talk token.
func DefaultPath(tokenPath string) string {
	if tokenPath == "" {
		return ""
	}
	return filepath.Join(filepath.Dir(tokenPath), "board.json")
}
