package office

import (
	"cmp"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

// The engine can seat Claude, Codex, and every model that OpenCode knows on
// its machine. A seat keeps its model for the whole swarm.

// SeatModel is a model a new member can run on.
type SeatModel struct {
	Provider string `json:"provider"` // claude, codex or opencode
	ID       string `json:"id"`       // what the CLI wants: "sonnet", "opencode/hy4-flash-free"
	Name     string `json:"name"`
	Free     bool   `json:"free,omitempty"`
	Context  int    `json:"context,omitempty"` // tokens
	Released int64  `json:"released,omitempty"`
	Brain    string `json:"brain,omitempty"` // its character, if it has its own
	machine  string // where it is seated
}

// Seats asks for new members on one model.
type Seats struct {
	Provider string `json:"provider"`
	Model    string `json:"model"` // autoModel: a different OpenCode model for each
	Count    int    `json:"count"`
	Machine  string `json:"machine"` // where they run, "": that of the swarm
}

const (
	autoModel  = "auto"
	minContext = 60000 // the rules, the debate and some files must fit
)

var (
	claudeModels = []SeatModel{{Provider: "claude", ID: "sonnet", Name: "Sonnet"}, {Provider: "claude", ID: "haiku", Name: "Haiku"}, {Provider: "claude", ID: "opus", Name: "Opus"}}
	modelRe      = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/@+#-]{0,159}$`) // it goes on a command line
)

// catalog is all that can be seated. It may start a process: s.mu is not held.
func (s *Service) catalog() []SeatModel { return catalogOf(s.Models, s.HasClaude) }

func hasClaude(l []SeatModel) bool {
	return slices.ContainsFunc(l, func(m SeatModel) bool { return m.Provider == "claude" })
}

func catalogOf(models func() []SeatModel, claude func() bool) []SeatModel {
	out := []SeatModel{}
	if claude == nil || claude() {
		out = append(out, claudeModels...)
	}
	if models != nil {
		for _, m := range models() {
			if modelRe.MatchString(m.ID) && (m.Provider == "codex" || m.Provider == "opencode") {
				m.Brain = claudestate.BrainOf(m.ID)
				out = append(out, m)
			}
		}
	}
	return out
}

// seatModels turns a request into one model for each seat. catalogs is what
// each machine has, home that of the swarm.
func seatModels(catalogs map[string][]SeatModel, home string, want []Seats) (out []SeatModel, err error) {
	used := map[string]int{} // by the automatic choice, whatever the machine
	for _, q := range want {
		at := cmp.Or(q.Machine, home)
		if q.Count < 0 || q.Count > maxPeers || len(out)+q.Count > maxPeers {
			return nil, fmt.Errorf("%d agents at most", maxPeers)
		}
		if q.Count == 0 {
			continue
		}
		pool := []SeatModel{}
		for _, m := range catalogs[at] {
			if m.Provider == q.Provider && (m.ID == q.Model || q.Model == autoModel && q.Provider == "opencode") {
				pool = append(pool, m)
			}
		}
		if q.Model == autoModel {
			pool = suited(pool)
		}
		if len(pool) == 0 {
			return nil, fmt.Errorf("the model “%s” (%s) is not available on %s: refresh the list", short(q.Model, 80), short(q.Provider, 20), cmp.Or(short(at, 64), "this machine"))
		}
		for range q.Count {
			m := slices.MinFunc(pool, func(x, y SeatModel) int { return used[x.ID] - used[y.ID] }) // the first of the least used
			if q.Model == autoModel {
				used[m.ID]++
			}
			m.machine = at
			out = append(out, m)
		}
	}
	return out, nil
}

// suited orders the models of the automatic choice: room for a whole debate
// first, then the most recent.
func suited(l []SeatModel) []SeatModel {
	room := func(m SeatModel) int {
		if m.Context > 0 && m.Context < minContext {
			return 1
		}
		return 0
	}
	slices.SortStableFunc(l, func(x, y SeatModel) int {
		return cmp.Or(room(x)-room(y), cmp.Compare(y.Released, x.Released), strings.Compare(x.ID, y.ID))
	})
	if i := slices.IndexFunc(l, func(m SeatModel) bool { return room(m) == 1 }); i > 0 {
		l = l[:i]
	}
	return l
}

// sit gives its model to a member that the engine runs.
func (p *Peer) sit(m SeatModel) {
	p.Provider, p.Model = m.Provider, m.ID
}

func (p *Peer) provider() string { return cmp.Or(p.Provider, "claude") }

// model is what the member runs on; those launched before the seats had a
// model follow the swarm.
func (a *Auto) model(p *Peer) string {
	if p.Model != "" || p.Deployed {
		return p.Model
	}
	return a.Model
}

// look is the character of a member: the one its sessions have in the office.
func (p *Peer) look() string {
	if b := claudestate.BrainOf(p.Model); b != "" && p.provider() != "claude" {
		return b
	}
	if p.provider() == "claude" {
		return ""
	}
	return p.Provider
}

// onAir is what a member was last seen doing, and since when.
type onAir struct {
	state claudestate.State
	since time.Time
}

// OnAir gives the members that are speaking now on Codex or OpenCode, as
// sessions of this machine. Their CLIs run without a terminal, so the scan of
// the sessions leaves them out; that of Claude Code already finds its own.
func (s *Service) OnAir() []claudestate.Agent {
	s.mu.Lock()
	defer s.mu.Unlock()
	here := []claudestate.Agent{}
	for m, l := range s.airing() {
		if s.away(m) == "" {
			here = append(here, l...)
		}
	}
	return here
}

// Abroad gives those of the swarms that run on other machines, by machine.
func (s *Service) Abroad() map[string][]claudestate.Agent {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := s.airing()
	for m := range out {
		if s.away(m) == "" {
			delete(out, m)
		}
	}
	return out
}

// airing is all of them, by machine. s.mu is held.
func (s *Service) airing() map[string][]claudestate.Agent {
	out := map[string][]claudestate.Agent{}
	now, live := s.now(), map[string]onAir{}
	for _, w := range s.st.Swarms {
		if w.Auto == nil || !w.Closed.IsZero() || now.Sub(w.Auto.Beat) > silentAfter {
			continue // the engine of a silent swarm may be dead
		}
		for _, p := range w.Auto.Peers {
			if !p.Running || p.Deployed || p.provider() == "claude" {
				continue
			}
			m := machineOf(p)
			is := onAir{claudestate.Thinking, now.UTC().Truncate(time.Second)}
			if p.Doing == doTask {
				is.state = claudestate.Working
			}
			if was, ok := s.onAir[p.SID]; ok && was.state == is.state {
				is = was
			}
			live[p.SID] = is
			out[m] = append(out[m], claudestate.Agent{SessionID: p.SID, Name: p.Name, Project: w.Name, Cwd: cmp.Or(s.engineOf(w, m).dir, w.Auto.Dir),
				Provider: p.Provider, Brain: claudestate.BrainOf(p.Model), State: is.state, Since: is.since})
		}
	}
	s.onAir = live
	return out
}

// RestKey names the usage limit a seat depends on: when it is reached, all
// the seats that share it wait together, and only they.
func RestKey(provider, model string) string {
	switch provider {
	case "", "claude":
		return "claude"
	case "opencode":
		account, _, _ := strings.Cut(model, "/")
		if account == "opencode" {
			return model // the free models each have their own limit
		}
		return "opencode/" + account
	}
	return provider
}

var errAllRest = errors.New("no usage left")

// rest marks the members whose usage limit is reached, while others can go
// on. When nobody can, the swarm only waits: nobody is left out.
func (w *Swarm) rest(keys func(*Peer) []string) error {
	a, left := w.Auto, 0
	resting := func(p *Peer) bool {
		return p.Away == outLimit || !p.Deployed && slices.Contains(keys(p), RestKey(p.Provider, p.Model))
	}
	for _, p := range a.Peers {
		if !resting(p) && p.Away == "" {
			left++
		}
	}
	for _, p := range a.Peers {
		p.Resting = left > 0 && resting(p)
	}
	if left == 0 {
		return errAllRest
	}
	return nil
}

func (w *Swarm) someRest() bool {
	return slices.ContainsFunc(w.Auto.Peers, (*Peer).out)
}
