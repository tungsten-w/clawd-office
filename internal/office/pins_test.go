package office

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

func (w *world) fetch(path string, v any) {
	w.Helper()
	r := httptest.NewRequest("GET", path, nil)
	r.Header.Set(talk.Header, token)
	rec := httptest.NewRecorder()
	w.mux.ServeHTTP(rec, r)
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), v) != nil {
		w.Fatal(path, rec.Code, rec.Body)
	}
}

func TestPins(t *testing.T) {
	w := newWorld(t, "ada", "bob")
	w.want("ada", "dire", `{"a":"utilisateur","texte":"Sign in on the tablet"}`, 200, "Pinned")
	w.want("bob", "dire", `{"a":"@User","texte":"Which colour?"}`, 200, "Pinned")
	w.want("ada", "dire", `{"a":"bob","texte":"not for the user"}`, 200)
	if len(w.told) != 1 || !strings.HasPrefix(w.told[0], "bob") {
		t.Error("a message to the user woke an agent:", w.told)
	}
	var l []pin
	if w.fetch("/office/epingles", &l); len(l) != 2 || l[0].Name != "ada" || l[1].Text != "Which colour?" {
		t.Fatalf("%+v", l)
	}
	if c, s := w.post("/office/epingles/"+l[1].ID, map[string]any{"texte": "blue"}); c != 204 {
		t.Fatal(c, s)
	}
	w.want("bob", "lire", "", 200, "the user", "blue", "Which colour?", "to you")
	if c, _ := w.post("/office/epingles/"+l[0].ID, map[string]any{}); c != 204 {
		t.Fatal(c)
	}
	if w.want("ada", "lire", "", 200); len(w.s.pins()) != 0 {
		t.Error("still pinned", w.s.pins())
	}

	// Nobody reads the answer: it stays pinned.
	w.want("bob", "dire", `{"a":"utilisateur","texte":"Still there?"}`, 200)
	w.list = w.list[:1]
	if c, s := w.post("/office/epingles/"+w.s.pins()[0].ID, map[string]any{"texte": "yes"}); c != 422 || !strings.Contains(s, "no longer online") {
		t.Error(c, s)
	}
	if len(w.s.pins()) != 1 {
		t.Error("lost")
	}
}

func TestPinInSwarm(t *testing.T) {
	f := launched(t, 3, 1, 60, nil)
	// Even while the tracks are sealed.
	m := Agent{Key: f.key(0), Name: f.peer(0).Name, swarm: "villa"}
	if out, err := f.s.say(t.Context(), m, &Request{To: "utilisateur", Text: "Type your password on the tablet"}); err != nil || !strings.Contains(out, "Pinned") {
		t.Fatal(out, err)
	}
	if s := f.s.pinLines(f.sw); !strings.Contains(s, "on the tablet") {
		t.Error("the others do not see it:", s)
	}
	p := f.s.pins()[0]
	if p.Swarm != "villa" {
		t.Errorf("%+v", p)
	}
	if err := f.s.unpin(p.ID, "done"); err != nil {
		t.Fatal(err)
	}
	last := f.s.st.Messages[len(f.s.st.Messages)-1]
	if last.To != "essaim:villa" || last.About != m.Name || len(last.For) != 3 || !f.s.userSpoke(f.sw, f.sw.Created.Add(-time.Second)) || len(f.s.pins()) != 0 {
		t.Errorf("%+v", last)
	}
}

// The page and the ranking of staffing must tell the same story.
func TestGainsAddUp(t *testing.T) {
	f := launched(t, 3, 1, 60, nil)
	a, now := f.sw.Auto, f.s.now()
	k := []string{f.key(0), f.key(1), f.key(2)}
	a.Tracks = []*Track{{ID: 1, By: k[0], At: now}, {ID: 2, By: k[1], At: now}}
	f.sw.Tasks = []*Task{{ID: 1, By: k[0], Taken: now, Done: now}, {ID: 2, By: k[1], Taken: now}, {ID: 3}}
	f.sw.Proposals = []*Proposal{
		{ID: 1, By: k[1], Status: "adoptée", Votes: map[string]Vote{k[1]: {Yes: true}, k[0]: {Yes: true}, k[2]: {Proxy: "limit"}}},
		{ID: 2, By: k[2], Status: "rejetée", Votes: map[string]Vote{k[0]: {}}}}
	a.Objections = []*Objection{{ID: 1, By: k[2], To: k[0], State: stConceded}, {ID: 2, By: k[2], To: k[0], State: stConceded, Turn: k[0]}, {ID: 3, By: k[0], To: k[1], State: stOpen}}
	sums := func() map[string]int {
		m := map[string]int{}
		for _, g := range f.sw.gains() {
			m[g.Key] += g.Points
		}
		return m
	}
	for _, opened := range []bool{false, true} {
		if opened {
			a.Opened = now
		}
		got := sums()
		for _, c := range f.sw.staffing().Ranked {
			if got[c.Key] != c.Points {
				t.Errorf("opened %v, %s: %d on the page, %d in the ranking", opened, c.Name, got[c.Key], c.Points)
			}
		}
	}
	if s := sums(); s[k[0]] != 9 || s[k[1]] != 6 || s[k[2]] != 3 {
		t.Error(s)
	}
	var v struct {
		Swarms []struct{ Name string }
		Swarm  struct {
			Name    string
			Tasks   int
			Done    int
			Members []struct{ Task int }
		}
	}
	if f.fetch("/office/performance", &v); v.Swarm.Name != "villa" || v.Swarm.Done != 1 || v.Swarm.Members[1].Task != 2 || len(v.Swarms) != 1 {
		t.Errorf("%+v", v)
	}
	v.Swarm.Name = ""
	if f.fetch("/office/performance?essaim=nope", &v); v.Swarm.Name != "" {
		t.Error("an unknown swarm shows another one")
	}
}
