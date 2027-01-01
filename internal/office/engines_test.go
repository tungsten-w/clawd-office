package office

import (
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

func on(machine string, m map[string]any) map[string]any { m["machine"] = machine; return m }

func TestOriginOfEachAgent(t *testing.T) {
	w, _, started := abroad(t)
	here := 0
	w.s.Launch = func(string) error { here++; return nil }
	// The model must exist where the agent comes from.
	if c, e := w.post("/office/essaims", seatLaunch(4, on("neon", seat("codex", "gpt-x", 1)))); c != 422 || !strings.Contains(e, "neon") {
		t.Error(c, e)
	}
	if c, e := w.post("/office/essaims", seatLaunch(4, on("old", seat("claude", "opus", 1)))); c != 502 || !strings.Contains(e, "too old") {
		t.Error(c, e)
	}
	if c, e := w.post("/office/essaims", seatLaunch(4, on("neon", seat("codex", "gpt-neon", 1)), seat("codex", "gpt-x", 1), on("neon", seat("claude", "opus", 1)))); c != 204 {
		t.Fatal(c, e)
	}
	sw := w.s.st.Swarms[0]
	a := sw.Auto
	from := []string{}
	for _, p := range a.Peers {
		from = append(from, machineOf(p))
	}
	// Those that say nothing come from where the swarm starts.
	if !slices.Equal(from, []string{"neon", "helium", "neon", "helium"}) || a.Machine != "helium" || here != 1 || len(*started) != 1 {
		t.Fatal(from, a.Machine, here, *started)
	}
	if r := sw.rules(a.Peers[0]); !strings.Contains(r, "helium, neon") || !strings.Contains(r, "you are on neon") {
		t.Error(r)
	}
	a.Debate = 0
	home, away := EngineAsk{Machine: "helium", Free: 1, Dir: "/h"}, EngineAsk{Machine: "neon", Free: 1, Dir: "/n"}
	engine := func(q *EngineAsk) []Turn {
		c := *q
		out := w.s.engine(sw, &c)
		for _, x := range out.Turns {
			q.Running = append(q.Running, x.SID)
			if p := sw.seated(x.SID); p == nil || machineOf(p) != q.Machine {
				t.Errorf("%s got the turn of %s", q.Machine, x.Name)
			}
		}
		if len(out.Drop) > 0 {
			t.Error("dropped", out.Drop)
		}
		return out.Turns
	}
	engine(&home)
	engine(&away)
	for range 3 {
		engine(&home)
		engine(&away)
	}
	if len(home.Running) != 2 || len(away.Running) != 2 || a.Turns != 4 || a.Dir != "/h" {
		t.Fatal(home.Running, away.Running, a.Turns, a.Dir)
	}
	// A limit there is not a limit here.
	for _, q := range []*EngineAsk{&home, &away} {
		for _, sid := range q.Running {
			q.Ended = append(q.Ended, Ended{SID: sid})
		}
		q.Running, q.Free = nil, 0
	}
	away.Rest = []string{"claude"}
	engine(&home)
	engine(&away)
	if a.Peers[0].Resting || !a.Peers[2].Resting || a.Peers[3].Resting {
		t.Error("resting:", a.Peers[0].Resting, a.Peers[2].Resting, a.Peers[3].Resting)
	}
	// neon falls silent: its members are out, the others go on, and it is called again.
	home.Ended, away.Ended, away.Rest = nil, nil, nil
	w.now = w.now.Add(2 * engineGone)
	engine(&home)
	if a.Peers[0].Away != outOffline || a.Peers[1].Away != "" || a.Paused || len(a.Faults) == 0 {
		t.Fatalf("%+v", a.Peers[0])
	}
	engine(&away)
	if a.Peers[0].Away != "" {
		t.Error("still out")
	}
	// The end: the judge waits for the files of neon.
	sw.Closed = w.now
	if w.s.settled(sw, "helium") {
		t.Error("neon has not given its files")
	}
	away.Final = true
	engine(&away)
	if !w.s.settled(sw, "helium") {
		t.Error("neon has given its files")
	}
}

func TestShareable(t *testing.T) {
	for p, want := range map[string]bool{"a.md": true, "d/é b.md": true, ".env.example": true, "": false, "..": false, "../a": false, "/a": false, "a/../b": false, "a//b": false, ".git/config": false, "x/.GIT/config": false,
		"x/node_modules/y": false, ".claude/settings.json": false, "a\nb": false, `a\b`: false, SyncTemp + "x": false} {
		if Shareable(p) != want {
			t.Errorf("%q", p)
		}
	}
	w := newWorld(t, "ada")
	for _, m := range []string{"GET", "PUT", "DELETE"} {
		r := httptest.NewRequest(m, "/office/partage/villa?path=a", nil)
		rec := httptest.NewRecorder()
		w.mux.ServeHTTP(rec, r)
		if rec.Code != 401 {
			t.Error(m, rec.Code)
		}
		r.Header.Set(talk.Header, token)
		rec = httptest.NewRecorder()
		w.mux.ServeHTTP(rec, r)
		if rec.Code != 404 {
			t.Error(m, rec.Code)
		}
	}
}

// A machine without Claude Code: no Claude there, and the judge goes where one is.
func TestWithoutClaude(t *testing.T) {
	w, h, started := abroad(t)
	here := 0
	w.s.Launch = func(string) error { here++; return nil }
	h.HasClaude = func() bool { return false }
	if l, err := w.s.catalogAt("neon"); err != nil || hasClaude(l) || len(l) != 1 {
		t.Fatal(l, err)
	}
	q := seatLaunch(4, on("neon", seat("claude", "opus", 4)))
	q["machine"] = "neon"
	if c, e := w.post("/office/essaims", q); c != 422 || !strings.Contains(e, "not available on neon") {
		t.Error(c, e)
	}
	q = seatLaunch(4, seat("codex", "gpt-neon", 4))
	q["machine"] = "neon"
	if c, e := w.post("/office/essaims", q); c != 204 {
		t.Fatal(c, e)
	}
	sw := w.s.st.Swarms[0]
	if a := sw.Auto; a.Machine != "neon" || sw.judgeAt() != "helium" || !slices.Equal(sw.machines(), []string{"neon", "helium"}) || here != 1 || len(*started) != 1 {
		t.Fatal(a.Machine, sw.judgeAt(), sw.machines(), here, *started)
	}
	// Nobody has it.
	w.s.HasClaude = h.HasClaude
	sw.Closed = w.now
	q["essaim"] = "villa2"
	if c, e := w.post("/office/essaims", q); c != 422 || !strings.Contains(e, "for the judge") {
		t.Error(c, e)
	}
}
