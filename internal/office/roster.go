package office

import (
	"cmp"
	"errors"
	"fmt"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

// Called under the board lock, both when showing the picker and at launch.
// A busy session may come: it takes its first turn once it is free (outBusy).
// So may a member of a swarm that the agents opened themselves: only a
// launched one, which gives the turns, holds its members (a.swarm).
func (s *Service) available(a Agent) bool {
	if a.away || a.swarm != "" || a.limited || a.sid == "" || a.State == claudestate.Error {
		return false
	}
	switch a.Provider {
	case "", "claude", "codex", "opencode":
	default:
		return false
	}
	return s.Notify != nil
}

// The first session frames the goal. The engine runs the members of the other seats.
func (s *Service) selectedAgents(keys []string, count int) ([]Agent, error) {
	if len(keys) == 0 {
		return nil, nil
	}
	if len(keys) > count {
		return nil, errors.New("more sessions than seats")
	}
	pool := map[string]Agent{}
	for _, a := range s.agents() {
		if s.available(a) {
			pool[a.Key] = a
		}
	}
	var out []Agent
	for _, k := range keys {
		a, ok := pool[k]
		if !ok {
			return nil, fmt.Errorf("%w: refresh available agents", errRosterChanged)
		}
		delete(pool, k)
		out = append(out, a)
	}
	return out, nil
}

// borrow makes a member of an open session: it keeps its conversation, and its
// private SID here is synthetic. The council never reads its transcript.
func (p *Peer) borrow(a Agent) {
	p.Key, p.Deployed, p.Provider, p.SessionName = a.Key, true, cmp.Or(a.Provider, "claude"), a.Name
}

// An existing session takes its turn through the authenticated Office inbox.
// Only the generic wake-up goes to the terminal, never user or agent text.
type assignment struct {
	Prompt string    `json:"prompt"`
	Sent   time.Time `json:"sent"`
	Read   time.Time `json:"read,omitzero"`
	Idle   time.Time `json:"idle,omitzero"`
}

func (s *Service) deployedPrompt(key string) string {
	w := s.launchedOf(key)
	if w == nil || w.Auto.Paused {
		return ""
	}
	p := w.peer(key)
	t := p.Assignment
	if t == nil || !t.Read.IsZero() {
		return ""
	}
	t.Read = s.now()
	return w.rules(p) + "\n\n" + t.Prompt
}

// Count reserved turns against the same concurrency limit as engine processes.
// Require an acknowledged prompt and sustained idle state before releasing a seat.
func (s *Service) syncDeployed(w *Swarm) int {
	var live map[string]Agent
	running := 0
	for _, p := range w.Auto.Peers {
		if !p.Deployed || !w.Closed.IsZero() {
			continue
		}
		if live == nil {
			live = map[string]Agent{}
			for _, a := range s.agents() {
				live[a.Key] = a
			}
		}
		a := live[p.Key]
		t := p.Assignment
		p.Away = ""
		if a.limited && !a.away && a.Key != "" { // the others go on, the clerk votes for it
			p.Away, p.Assignment, p.Running = outLimit, nil, false
			continue
		}
		if t == nil && a.State != claudestate.Idle && a.State != claudestate.Sleeping && !a.away && a.Key != "" {
			p.Away, p.Running = outBusy, false // with something else: it comes back when it is free
			continue
		}
		if a.away || a.Key == "" || a.State == claudestate.Error || (t != nil && t.Read.IsZero() && s.now().Sub(t.Sent) > 2*time.Minute) {
			if !w.Auto.Paused {
				w.Auto.Paused = true
				w.Auto.Why = fmt.Sprintf("%s is unavailable or did not read its turn. Check the session and resume.", p.Name)
			}
			if t != nil && t.Read.IsZero() {
				p.Assignment = nil
				p.Running = false
			}
			continue
		}
		if t != nil && !t.Read.IsZero() {
			if a.State != claudestate.Idle && a.State != claudestate.Sleeping {
				t.Idle = time.Time{}
			} else if t.Idle.IsZero() {
				t.Idle = s.now()
			} else if s.now().Sub(t.Idle) >= 6*time.Second {
				p.Assignment = nil
			}
		}
		p.Running = p.Assignment != nil
		if p.Running {
			running++
		}
	}
	return running
}
