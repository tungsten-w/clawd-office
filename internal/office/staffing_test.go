package office

import (
	"encoding/json"
	"github.com/tungsten-w/clawd-office/internal/talk"
	"net/http/httptest"
	"testing"
	"time"
)

func TestStaffing(t *testing.T) {
	x := newWorld(t)
	x.s.Launch = func(string) error { return nil }
	w, err := x.s.launch(&launch{Name: "villa", Goal: "Build", Count: 7, Max: 100, AtOnce: 2, Model: "sonnet", Rights: "fichiers"})
	if err != nil {
		t.Fatal(err)
	}
	a := w.Auto
	a.Opened = x.now
	p := a.Peers
	for _, m := range p {
		m.Turns = 3
	}
	p[6].Turns = 0
	p[5].Running = true
	w.Tasks = []*Task{{ID: 1, By: p[1].Key, Done: x.now}, {ID: 2, By: p[4].Key}}
	w.Proposals = []*Proposal{{By: p[2].Key, Status: "adoptée"}}
	a.Objections = []*Objection{{By: p[3].Key, To: p[4].Key, Turn: p[3].Key}}
	const path = "/office/essaims/villa/effectif"
	get := func() staffingView {
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set(talk.Header, token)
		rec := httptest.NewRecorder()
		x.mux.ServeHTTP(rec, r)
		var v staffingView
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &v) != nil {
			t.Fatal(rec.Body)
		}
		return v
	}
	v := get()
	if v.Remove != 3 || v.Hire != maxPeers-7 || v.Ranked[0].Key != p[0].Key || v.Ranked[1].Key != p[2].Key {
		t.Fatal(v)
	}
	for _, n := range []int{-1, 0, maxPeers - 6} {
		if c, _ := x.post(path, map[string]any{"roster": v.Roster, "hire": n}); c != 422 {
			t.Fatal(c)
		}
	}
	q := map[string]any{"roster": v.Roster, "remove": 2, "selected": []string{p[0].Key, p[2].Key}}
	p[0].Running = true
	if c, _ := x.post(path, q); c == 204 {
		t.Fatal("removed a busy agent")
	}
	p[0].Running = false
	if c, e := x.post(path, q); c != 204 {
		t.Fatal(c, e)
	}
	if len(a.Peers) != 5 || len(a.Former) != 2 || len(w.Members) != 5 || w.peer(p[0].Key) != nil {
		t.Fatal("membership")
	}
	if c, _ := x.post(path, q); c != 409 {
		t.Fatal("stale request", c)
	}
	if c, e := x.post(path, map[string]any{"roster": get().Roster, "hire": maxPeers - 5}); c != 204 {
		t.Fatal(c, e)
	}
	if len(w.Members) != maxPeers || len(a.Peers) != maxPeers || a.Max != 100 || a.AtOnce != 2 {
		t.Fatal(a)
	}
	names := map[string]bool{}
	for _, m := range append(a.Peers, a.Former...) {
		if names[m.Name] {
			t.Fatal(m.Name)
		}
		names[m.Name] = true
	}
	if c, _ := x.post(path, map[string]any{"roster": get().Roster, "hire": 1}); c != 422 {
		t.Fatal(c)
	}
	w.Closed = x.now
	if c, _ := x.post(path, q); c != 404 {
		t.Fatal(c)
	}
}

func TestStaffingRanking(t *testing.T) {
	a := &Auto{Peers: []*Peer{{Key: "a", Turns: 2}, {Key: "b", Turns: 10}, {Key: "c", Turns: 1}}}
	w := &Swarm{Auto: a, Tasks: []*Task{{By: "b", Done: newWorld(t).now}}, Proposals: []*Proposal{{Status: "rejetée", Votes: map[string]Vote{"a": {}, "c": {}}}}}
	v := w.staffing()
	if v.Remove != 1 || v.Ranked[0].Key != "b" || v.Ranked[2].Key != "c" {
		t.Fatal(v)
	}
	w.Proposals[0].Status = ""
	if v = w.staffing(); v.Remove != 1 || v.Ranked[0].Key != "b" {
		t.Fatal(v)
	}
}

// The page plays the departures and the arrivals: they are dated events, and
// a fired member stays known.
func TestStaffingOnScreen(t *testing.T) {
	x := newWorld(t)
	x.s.Launch = func(string) error { return nil }
	w, err := x.s.launch(&launch{Name: "villa", Goal: "Build", Count: 4, Max: 100, AtOnce: 2, Model: "sonnet", Rights: "fichiers"})
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range w.Auto.Peers {
		p.Turns = 1
	}
	v := w.staffing()
	out := v.Ranked[0]
	if err := x.s.resizeSwarm(w, staffingRequest{Remove: 1, Roster: v.Roster, Selected: []string{out.Key}}); err != nil {
		t.Fatal(err)
	}
	if err := x.s.resizeSwarm(w, staffingRequest{Hire: 1, Roster: w.staffing().Roster}); err != nil {
		t.Fatal(err)
	}
	in := w.Auto.Peers[3]
	got := map[string]string{}
	for _, e := range x.s.history(w) {
		if e.Kind == evHire || e.Kind == evFire {
			got[e.Kind] += e.Who
			if e.T != x.now.UnixMilli() {
				t.Error("date", e)
			}
		}
	}
	if len(got) != 2 || got[evFire] != out.Name || got[evHire] != in.Name {
		t.Fatal(got)
	}
	// Fired by an older version: no date, the end of the swarm stands for it.
	old := &Peer{SID: "old", Name: "Old"}
	w.Closed = x.now
	if at := w.firedAt(old); !at.Before(w.Closed) || at.Before(w.Closed.Add(-time.Second)) {
		t.Error(at)
	}
	w.Closed = time.Time{}
	b, _ := json.Marshal(x.s.picture(w))
	var p struct {
		Now []struct {
			Name  string `json:"nom"`
			Hired int64  `json:"embauche"`
		} `json:"membres"`
		Former []struct {
			Name  string `json:"nom"`
			Fired int64  `json:"vire"`
		} `json:"anciens"`
	}
	if json.Unmarshal(b, &p) != nil || len(p.Now) != 4 || p.Now[0].Hired != 0 || p.Now[3].Hired == 0 || len(p.Former) != 1 || p.Former[0].Name != out.Name || p.Former[0].Fired == 0 {
		t.Fatal(string(b))
	}
}

// Sixty members, each with a name and a point of view of its own.
func TestCast(t *testing.T) {
	seen := map[string]bool{}
	for _, c := range cast {
		for _, x := range c {
			if x == "" || seen[x] {
				t.Errorf("empty or twice: %q", x)
			}
			seen[x] = true
		}
	}
	x := newWorld(t)
	x.s.Launch = func(string) error { return nil }
	q := launch{Name: "foule", Goal: "Build", Count: 60, Max: 900, AtOnce: 6, Model: "sonnet", Rights: "fichiers"}
	if w, err := x.s.launch(&q); err != nil || len(w.Members) != 60 {
		t.Fatal(err)
	}
	q.Name, q.Count = "trop", 61
	if _, err := x.s.launch(&q); err == nil {
		t.Fatal("61 accepted")
	}
}
