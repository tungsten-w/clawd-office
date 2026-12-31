package office

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"time"
)

type fired struct {
	Swarm   string `json:"essaim"`  // the one it was in
	Session bool   `json:"session"` // it has a session of its own, still to end
}

// fireAgent takes an agent out of its swarm because the user says so, even in
// the middle of a turn: what it held goes back to the others. An agent that
// is in no swarm only has its session.
func (s *Service) fireAgent(key string) (fired, error) {
	for _, w := range s.st.Swarms {
		if w.Auto == nil {
			continue
		}
		p := w.peer(key)
		if p == nil || !w.Closed.IsZero() {
			if j := w.Auto.Judge; j != nil && key == w.Auto.Machine+"/"+j.SID {
				return fired{}, fmt.Errorf("this is the judge of “%s”: it leaves by itself", w.Name)
			}
			continue
		}
		if len(w.Auto.Peers) <= minPeers {
			return fired{}, fmt.Errorf("“%s” needs %d agents: hire another one first, or stop the swarm", w.Name, minPeers)
		}
		return fired{Swarm: w.Name, Session: p.Deployed}, s.expel(w, p, nil)
	}
	return fired{Session: true}, nil
}

func (s *Service) expel(w *Swarm, p *Peer, d *departure) error {
	a := w.Auto
	peers, former, members := a.Peers, a.Former, w.Members
	gone := *p
	gone.Fired, gone.Running, gone.Assignment, gone.Departure = s.now(), false, nil, d
	a.Peers = slices.DeleteFunc(slices.Clone(peers), func(x *Peer) bool { return x == p })
	a.Former = append(slices.Clone(former), &gone)
	w.Members = maps.Clone(members)
	delete(w.Members, p.Key)
	for _, t := range w.Tasks {
		if t.By == p.Key && t.Done.IsZero() {
			t.By, t.ByName, t.Taken, t.Tries = "", "", time.Time{}, 0
		}
	}
	delete(s.st.Works, p.Key)
	for _, o := range a.Objections { // as when it stays silent
		switch {
		case o.Turn == "" || o.Turn != p.Key:
		case o.State == stConceded:
			s.closeObj(o, stConceded)
		case o.Turn == o.To:
			s.closeObj(o, stNoAnswer)
		default:
			s.closeObj(o, stKept)
		}
	}
	for _, v := range w.Proposals {
		if v.Status == "" {
			delete(v.Votes, p.Key) // the thresholds count those who are left
			delete(v.Proxies, p.Key)
		}
	}
	if a.Coordinator == p.Key {
		a.Coordinator = ""
	}
	if err := s.save(); err != nil {
		a.Peers, a.Former, w.Members = peers, former, members
		return errors.New("unable to save the team")
	}
	return nil
}
