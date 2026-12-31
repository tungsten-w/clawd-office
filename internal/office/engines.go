package office

import (
	"cmp"
	"slices"
	"strings"
	"sync"
	"time"
)

// The members of a swarm may be on several machines: each machine then has
// its own engine, and the office gives each one the turns of its members. The
// shared folder is the same everywhere because the engines keep it so
// (files.go). With one machine nothing of this shows.

const engineGone = time.Minute // without a sign, an engine is gone: the others go on

// engineAt is what the engine of one machine last said. It is not on the
// board: the engines say it again every few seconds.
type engineAt struct {
	beat    time.Time
	running []string
	free    int
	rest    []string
	why     string
	dir     string
	final   bool // nothing runs there and its files are here
	tried   time.Time
}

func machineOf(p *Peer) string { m, _, _ := strings.Cut(p.Key, "/"); return m }

// machines are those with an engine: that of the swarm first, with the folder
// the user opens, that of the judge, then those of the members.
func (w *Swarm) machines() []string {
	out := []string{w.Auto.Machine}
	if m := w.judgeAt(); m != w.Auto.Machine {
		out = append(out, m)
	}
	for _, p := range w.Auto.Peers {
		if m := machineOf(p); !p.Deployed && !slices.Contains(out, m) {
			out = append(out, m)
		}
	}
	return out
}

// judgeAt is where the judge runs: with the swarm, or on a machine that has
// Claude if this one does not.
func (w *Swarm) judgeAt() string { return cmp.Or(w.Auto.JudgeAt, w.Auto.Machine) }

func (w *Swarm) spread() bool { return len(w.machines()) > 1 }

// seated finds a member that an engine runs.
func (w *Swarm) seated(sid string) *Peer {
	for _, p := range w.Auto.Peers {
		if p.SID == sid && !p.Deployed {
			return p
		}
	}
	return nil
}

func (s *Service) engineOf(w *Swarm, machine string) *engineAt {
	if s.engines == nil {
		s.engines = map[string]map[string]*engineAt{}
	}
	id := w.id()
	if s.engines[id] == nil {
		s.engines[id] = map[string]*engineAt{}
	}
	e := s.engines[id][machine]
	if e == nil {
		e = &engineAt{}
		s.engines[id][machine] = e
	}
	return e
}

func (s *Service) fresh(e *engineAt) bool {
	return !e.beat.IsZero() && s.now().Sub(e.beat) < engineGone
}

// gone: this machine had the time to give a sign, and did not.
func (s *Service) gone(w *Swarm, machine string) bool {
	e := s.engineOf(w, machine)
	since := e.beat
	for _, t := range []time.Time{s.born, w.Created, e.tried} {
		if since.IsZero() || e.beat.IsZero() && t.After(since) {
			since = t
		}
	}
	return s.now().Sub(since) >= engineGone
}

// hear notes what an engine says, and what its silence says of the others.
func (s *Service) hear(w *Swarm, q *EngineAsk) {
	a, e := w.Auto, s.engineOf(w, q.Machine)
	e.beat, e.running, e.free, e.rest, e.why, e.final = s.now(), slices.Clone(q.Running), q.Free, q.Rest, q.Why, q.Final
	if q.Dir != "" {
		e.dir = q.Dir
		if q.Machine == a.Machine {
			a.Dir = q.Dir
		}
	}
	lost := map[string]bool{}
	for _, m := range w.machines() {
		if lost[m] = m != q.Machine && s.gone(w, m); lost[m] {
			x := s.engineOf(w, m)
			x.running, x.free = nil, 0
			if w.Closed.IsZero() && !a.Paused {
				s.fault(w, "", m+" does not answer: its agents are out until it is back")
				s.wake(w, m, x)
			}
		}
	}
	for _, p := range a.Peers {
		if p.Deployed {
			continue
		}
		switch m := machineOf(p); {
		case m == q.Machine:
			p.Running = slices.Contains(q.Running, p.SID)
			if p.Away == outOffline {
				p.Away = ""
			}
		case lost[m]:
			p.Running, p.Away = false, outOffline
		}
	}
	if !a.Paused { // else the reason of the pause stays
		a.Why = s.waitsFor(w)
	}
}

// wake starts again, behind, the engine of a machine that fell silent.
func (s *Service) wake(w *Swarm, m string, e *engineAt) {
	if s.now().Sub(e.tried) < engineGone {
		return
	}
	e.tried = s.now()
	go s.startAt(w.Name, m) // an answer or not: hear sees the result
}

// waitsFor is what holds the swarm back, with the machine if there are several.
func (s *Service) waitsFor(w *Swarm) string {
	l, out := w.machines(), []string{}
	for _, m := range l {
		if e := s.engineOf(w, m); e.why != "" && s.fresh(e) {
			if len(l) > 1 {
				out = append(out, m+": "+e.why)
			} else {
				out = append(out, e.why)
			}
		}
	}
	return strings.Join(out, " · ")
}

// atWork counts the turns in progress in all the engines.
func (s *Service) atWork(w *Swarm) (n int) {
	for _, m := range w.machines() {
		e := s.engineOf(w, m)
		if !e.beat.IsZero() {
			n += len(e.running)
			continue
		}
		for _, p := range w.Auto.Peers { // it has not spoken since we started
			if p.Running && !p.Deployed && machineOf(p) == m {
				n++
			}
		}
	}
	return n
}

// canTurn: this member can be given a turn now, by some engine. The sessions
// that were already open are called by the engine of the swarm, or by any
// other while it is gone.
func (s *Service) canTurn(w *Swarm, p *Peer) bool {
	if p.Deployed {
		return true
	}
	e := s.engineOf(w, machineOf(p))
	return e.free > 0 && s.fresh(e)
}

// runs: the engine of this machine is the one to give this turn to.
func (s *Service) runs(w *Swarm, machine string, p *Peer) bool {
	if p.Deployed {
		return machine == w.Auto.Machine || s.gone(w, w.Auto.Machine)
	}
	return machineOf(p) == machine
}

func (s *Service) restOf(w *Swarm) func(*Peer) []string {
	return func(p *Peer) []string { return s.engineOf(w, machineOf(p)).rest }
}

// settled: every engine but this one has ended, and given its files.
func (s *Service) settled(w *Swarm, but string) bool {
	for _, m := range w.machines() {
		if e := s.engineOf(w, m); m != but && !e.final && !s.gone(w, m) {
			return false
		}
	}
	return true
}

// startAt starts the engine of a swarm on one machine.
func (s *Service) startAt(swarm, m string) error {
	if m == "" || s.away(m) == "" && m == s.self() {
		return s.Launch(swarm)
	}
	return s.call(startTime, "POST", m, "/talk/swarm/start", startAsk{Office: s.Base, Machine: m, Swarm: swarm}, nil)
}

// start starts all the engines of a swarm; with all, each one has to.
func (s *Service) start(w *Swarm, all bool) error {
	l := w.machines()
	errs := make([]error, len(l))
	var wg sync.WaitGroup
	for i, m := range l {
		e := s.engineOf(w, m)
		*e = engineAt{tried: s.now()} // it speaks again by itself
		wg.Go(func() { errs[i] = s.startAt(w.Name, m) })
	}
	wg.Wait()
	first := cmp.Or(errs...)
	if !all && slices.Contains(errs, nil) {
		return nil // hear leaves out those that do not come
	}
	return first
}
