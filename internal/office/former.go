package office

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"time"
)

// Dismissed is a member that was fired from a swarm of this machine.
type Dismissed struct {
	SID      string
	Provider string // "": Claude Code
	Name     string
	Angle    string
	Swarm    string
	Fired    time.Time
}

// Dismissed lists the members fired from the swarms, also those the board has
// forgotten. A session that was open before keeps living without its swarm: it
// is not one of them.
func (s *Service) Dismissed() []Dismissed {
	s.mu.Lock()
	swarms, seen, old := slices.Clone(s.st.Swarms), map[string]bool{}, []string{}
	out := []Dismissed{}
	add := func(w *Swarm) {
		if w.Auto == nil {
			return
		}
		for _, p := range w.Auto.Former {
			if !p.Deployed && !p.Fired.IsZero() && p.Turns > 0 {
				out = append(out, Dismissed{SID: p.SID, Provider: strings.TrimPrefix(p.Provider, "claude"), Name: p.Name, Angle: p.Angle, Swarm: w.Name, Fired: p.Fired})
			}
		}
	}
	for _, w := range swarms {
		seen[w.id()] = true
		add(w)
	}
	for id := range s.past {
		if !seen[id] {
			old = append(old, s.archivePath(id))
		}
	}
	s.mu.Unlock()
	for _, path := range old {
		w := &Swarm{}
		if b, err := os.ReadFile(path); err == nil && json.Unmarshal(b, w) == nil {
			add(w)
		}
	}
	return out
}
