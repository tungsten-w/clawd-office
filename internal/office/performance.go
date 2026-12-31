package office

import (
	"net/http"
	"slices"
	"strings"
	"time"
)

// What a member brought to its swarm. The same scale ranks who may leave
// (staffing) and draws the performance page: points, over the turns it got.
const (
	pointsTask  = 5 // a finished task
	pointsPlan  = 4 // a plan of its own, adopted
	pointsFix   = 3 // a defect it found, which the other one conceded
	pointsTrack = 2 // its track
	pointsVote  = 1 // a vote on the proposal of another
)

// gain is one of them, with its date.
type gain struct {
	T      int64  `json:"t"` // ms
	Key    string `json:"key"`
	Kind   string `json:"kind"` // task, plan, fix, track, vote
	Points int    `json:"points"`
	N      int    `json:"n"`
	Text   string `json:"text,omitempty"`
}

// gains are in order of time. Their sum is contribution.Points.
func (w *Swarm) gains() []gain {
	a, out := w.Auto, []gain{}
	add := func(t time.Time, key, kind string, points, n int, text string) {
		out = append(out, gain{t.UnixMilli(), key, kind, points, n, short(text, 140)})
	}
	for _, t := range w.Tasks {
		if t.By != "" && !t.Done.IsZero() {
			add(t.Done, t.By, "task", pointsTask, t.ID, t.Text)
		}
	}
	for _, p := range w.Proposals {
		if p.Status == "adoptée" {
			at := p.Settled
			if at.IsZero() {
				at = p.Created
			}
			add(at, p.By, "plan", pointsPlan, p.ID, p.Text)
		}
		for k, v := range p.Votes {
			if k == p.By || v.Proxy != "" {
				continue
			}
			at := v.At
			if at.IsZero() {
				at = p.Created
			}
			add(at, k, "vote", pointsVote, p.ID, "")
		}
	}
	for _, o := range a.Objections {
		if o.State == stConceded && o.Turn == "" {
			at := o.Closed
			if at.IsZero() {
				at = o.Created
			}
			add(at, o.By, "fix", pointsFix, o.ID, o.Text)
		}
	}
	if !w.sealed() { // do not reveal who wrote one
		for _, p := range slices.Concat(a.Peers, a.Former) {
			if t := a.trackOf(p.Key); t != nil {
				at := t.At
				if at.Before(a.Opened) {
					at = a.Opened
				}
				add(at, p.Key, "track", pointsTrack, t.ID, t.Title)
			}
		}
	}
	slices.SortFunc(out, func(x, y gain) int {
		if x.T != y.T {
			return int(x.T - y.T)
		}
		return strings.Compare(x.Key+x.Kind, y.Key+y.Kind)
	})
	return out
}

// performance is what the page draws. s.mu is held.
func (s *Service) performance(w *Swarm) map[string]any {
	type member struct {
		Key     string `json:"key"`
		Name    string `json:"name"`
		Model   string `json:"model"`
		Machine string `json:"machine"`
		Turns   int    `json:"turns"`
		Running bool   `json:"running,omitempty"`
		Resting bool   `json:"resting,omitempty"`
		Doing   string `json:"doing,omitempty"`
		Began   int64  `json:"began,omitempty"` // ms
		Task    int    `json:"task,omitempty"`  // the one it holds
		Left    bool   `json:"left,omitempty"`
		Judge   *int   `json:"judge,omitempty"` // points given at the end
	}
	a, open := w.Auto, w.Closed.IsZero()
	members := []member{}
	for i, p := range slices.Concat(a.Peers, a.Former) {
		m := member{Key: p.Key, Name: p.Name, Model: strings.TrimSuffix(p.provider()+" · "+a.model(p), " · "), Machine: machineOf(p), Turns: p.Turns, Left: i >= len(a.Peers)}
		if open && !m.Left {
			m.Running, m.Resting, m.Doing = p.Running, p.Resting, p.Doing
			if !p.Began.IsZero() {
				m.Began = p.Began.UnixMilli()
			}
			for _, t := range w.Tasks {
				if t.By == p.Key && t.Done.IsZero() {
					m.Task = t.ID
				}
			}
		}
		if a.Judge != nil {
			for _, n := range a.Judge.Notes {
				if n.Name == p.Name && !m.Left {
					m.Judge = &n.Points
				}
			}
		}
		members = append(members, m)
	}
	closed := int64(0)
	if !open {
		closed = w.Closed.UnixMilli()
	}
	return map[string]any{"name": w.Name, "created": w.Created.UnixMilli(), "closed": closed, "paused": a.Paused, "why": a.Why, "lost": open && !a.Paused && s.now().Sub(a.Beat) > time.Minute, "turns": a.Turns, "max": a.Max,
		"done": w.done(), "tasks": len(w.Tasks), "members": members, "gains": w.gains()}
}

// registerPerformance adds:
//
//	GET /office/performance?essaim=  the launched swarms, the last one first,
//	                                 and how the members of one do. By default,
//	                                 the last that runs, else the last.
func (s *Service) registerPerformance(mux *http.ServeMux, guard func(http.HandlerFunc) http.HandlerFunc, reply func(http.ResponseWriter, any)) {
	mux.HandleFunc("GET /office/performance", guard(func(w http.ResponseWriter, r *http.Request) {
		type row struct {
			Name   string `json:"name"`
			Closed bool   `json:"closed"`
		}
		want, list := r.URL.Query().Get("essaim"), []row{}
		var pick *Swarm
		s.mu.Lock()
		for _, x := range slices.Backward(s.st.Swarms) {
			if x.Auto == nil {
				continue
			}
			list = append(list, row{x.Name, !x.Closed.IsZero()})
			switch {
			case want != "":
				if x.Name == want && pick == nil {
					pick = x
				}
			case pick == nil || !pick.Closed.IsZero() && x.Closed.IsZero():
				pick = x
			}
		}
		out := map[string]any{"swarms": list, "swarm": nil}
		if pick != nil {
			out["swarm"] = s.performance(pick)
		}
		s.mu.Unlock()
		reply(w, out)
	}))
}
