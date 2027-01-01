package office

import (
	"strings"
	"sync"
	"testing"
	"time"
)

type calls struct {
	mu   sync.Mutex
	l    []string
	code []int
	text []string
}

func (c *calls) talk(machine, path string, body []byte) (int, string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.l = append(c.l, machine+" "+path+" "+string(body))
	code, text := 200, ""
	if len(c.code) > 0 {
		code, text, c.code, c.text = c.code[0], c.text[0], c.code[1:], c.text[1:]
	}
	return code, text
}

// The user takes members out one by one: they go back to a desk with their
// conversation, or out of the office.
func TestLeaveSwarm(t *testing.T) {
	deskEvery = time.Millisecond
	f := launched(t, 6, 0, 100, nil)
	c := &calls{}
	f.s.Talk = c.talk
	const path = "/office/essaims/villa/effectif"
	send := func(to string, keys ...string) (int, string) {
		return f.post(path, map[string]any{"roster": f.sw.staffing().Roster, "remove": len(keys), "selected": keys, "to": to})
	}
	settled := func(key string) departure {
		for range 500 {
			f.s.mu.Lock()
			for _, p := range f.sw.Auto.Former {
				if p.Key == key && p.Departure != nil && p.Departure.State != "" {
					d := *p.Departure
					f.s.mu.Unlock()
					return d
				}
			}
			f.s.mu.Unlock()
			time.Sleep(2 * time.Millisecond)
		}
		t.Fatal("never settled: ", key)
		return departure{}
	}
	ada := "helium/sid-ada"
	if code, e := f.post(path, map[string]any{"roster": f.sw.staffing().Roster, "hire": 1, "keys": []string{ada}}); code != 204 {
		t.Fatal(code, e)
	}
	// Nothing done yet: nothing to bring back.
	if code, _ := send("desk", f.key(0)); code != 422 {
		t.Error(code)
	}
	if code, _ := send("moon", f.key(0)); code != 422 {
		t.Error(code)
	}
	if code, _ := send("home", f.key(0), f.key(0)); code == 204 {
		t.Error("twice the same")
	}
	for _, p := range f.sw.Auto.Peers {
		p.Turns = 2
	}
	// A lent session has never left its conversation: nothing is asked of it.
	if code, e := send("desk", ada); code != 204 {
		t.Fatal(code, e)
	}
	if d := settled(ada); d.State != stGone || len(c.l) != 0 {
		t.Error(d, c.l)
	}
	if l := f.s.openSessions(); len(l) != 1 || l[0].Key != ada {
		t.Error("it is not free again", l)
	}
	// Born in the swarm, and in the middle of a turn: it waits for its end.
	p := f.peer(1)
	p.Running = true
	c.code, c.text = []int{409, 409}, []string{"it is still at work, without a terminal", "this agent is already here"}
	if code, e := send("desk", p.Key); code != 204 {
		t.Fatal(code, e)
	}
	if d := settled(p.Key); d.State != stGone || len(c.l) != 3 || !strings.HasPrefix(c.l[2], "helium former/"+p.SID+"/rehire {") {
		t.Error(d, c.l)
	}
	for _, e := range f.s.history(f.sw) {
		if e.Kind == evFire && !e.Desk {
			t.Error(e)
		}
	}
	// Codex is known by its seat, and needs a request.
	c.l = nil
	x := f.peer(1)
	x.Provider = "codex"
	c.code, c.text = []int{404}, []string{"404 page not found"}
	send("desk", x.Key)
	if d := settled(x.Key); d.State != stStuck || !strings.Contains(d.Why, "too old") || !strings.HasPrefix(c.l[0], "helium former/seat-"+x.SID+"/rehire") || !strings.Contains(c.l[0], "prompt") {
		t.Error(d, c.l)
	}
	// Out of the office: the lent session ends, the others end with their turn.
	c.l = nil
	if code, e := f.post(path, map[string]any{"roster": f.sw.staffing().Roster, "hire": 1, "keys": []string{ada}}); code != 204 {
		t.Fatal(code, e)
	}
	for _, q := range f.sw.Auto.Former { // the first departure of ada is over
		if q.Key == ada {
			q.Departure = nil
		}
	}
	y := f.peer(0).Key
	if code, e := send("home", ada, y); code != 204 {
		t.Fatal(code, e)
	}
	if settled(ada).State != stGone || settled(y).State != stGone || len(c.l) != 1 || c.l[0] != "helium sid-ada/fire {}" {
		t.Error(c.l)
	}
	// Two stay.
	k := []string{}
	for _, p := range f.sw.Auto.Peers[1:] {
		k = append(k, p.Key)
	}
	if code, _ := send("home", k...); code != 422 {
		t.Error(code, len(k))
	}
	if v := f.sw.staffing(); v.Free != len(v.Roster)-minPeers || len(v.Left) != 4 {
		t.Error(v.Free, v.Left)
	}
}
