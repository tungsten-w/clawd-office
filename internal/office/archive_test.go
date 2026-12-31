package office

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

func closedSwarm(name string, created, closed time.Time) *Swarm {
	return &Swarm{Name: name, Goal: "# Build a villa. Then sell it.", Members: map[string]string{"helium/a": "a"}, Created: created, Closed: closed}
}

func (w *world) get(path string, v any) int {
	r := httptest.NewRequest("GET", path, nil)
	r.Header.Set(talk.Header, token)
	rec := httptest.NewRecorder()
	w.mux.ServeHTTP(rec, r)
	if rec.Code == 200 && v != nil {
		if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
			w.Fatal(err)
		}
	}
	return rec.Code
}

func (w *world) save() {
	w.s.mu.Lock()
	defer w.s.mu.Unlock()
	if err := w.s.save(); err != nil {
		w.Fatal(err)
	}
}

func files(t *testing.T, s *Service) []string {
	l, err := filepath.Glob(filepath.Join(filepath.Dir(s.Path), archiveDir, "*"))
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func TestArchiveBeforeForgetting(t *testing.T) {
	w := newWorld(t)
	x := closedSwarm("villa", w.now.Add(-9*24*time.Hour), w.now.Add(-8*24*time.Hour))
	w.s.st.Swarms = []*Swarm{x, {Name: "live", Created: w.now}}
	w.save()
	if len(w.s.st.Swarms) != 1 || w.s.st.Swarms[0].Name != "live" {
		t.Fatalf("board: %v", w.s.st.Swarms)
	}
	l := files(t, w.s)
	if len(l) != 1 { // the one that runs is not archived
		t.Fatalf("files: %v", l)
	}
	if fi, _ := os.Stat(l[0]); fi.Mode().Perm() != 0o600 {
		t.Errorf("mode %v", fi.Mode())
	}
	// Another start still finds it.
	w.s.past = New(w.view, nil, w.s.Path).past
	var rows []Summary
	if w.get("/office/historique", &rows); len(rows) != 2 || rows[0].Name != "live" || rows[1].ID != x.id() || rows[1].Goal != "Build a villa." || rows[1].State != "closed" {
		t.Fatalf("rows: %+v", rows)
	}
	var rc Recap
	if c := w.get("/office/historique/"+x.id(), &rc); c != 200 || rc.ID != x.id() || rc.Map {
		t.Fatalf("recap %d: %+v", c, rc)
	}
	if c := w.get("/office/historique/..%2F..%2Fboard", nil); c != 404 {
		t.Errorf("path: %d", c)
	}
	rec := httptest.NewRecorder()
	w.mux.ServeHTTP(rec, httptest.NewRequest("GET", "/office/historique", nil))
	if rec.Code != 401 {
		t.Errorf("without the token: %d", rec.Code)
	}
}

func TestArchiveFailureKeepsTheSwarm(t *testing.T) {
	w := newWorld(t)
	dir := filepath.Join(filepath.Dir(w.s.Path), archiveDir)
	os.WriteFile(dir, nil, 0o600) // a file where the folder should be
	w.s.st.Swarms = []*Swarm{closedSwarm("villa", w.now.Add(-30*24*time.Hour), w.now.Add(-29*24*time.Hour))}
	w.save()
	if len(w.s.st.Swarms) != 1 {
		t.Fatal("forgotten without an archive")
	}
	os.Remove(dir)
	w.save()
	if len(w.s.st.Swarms) != 0 || len(files(t, w.s)) != 1 {
		t.Fatal("not archived once possible")
	}
}

func TestArchiveAtTheFirstStart(t *testing.T) {
	d := t.TempDir()
	path := filepath.Join(d, "board.json")
	now := time.Now()
	b, _ := json.Marshal(state{Swarms: []*Swarm{closedSwarm("old", now.Add(-99*time.Hour), now.Add(-98*time.Hour))}})
	os.WriteFile(path, b, 0o600)
	if s := New(nil, nil, path); len(files(t, s)) != 1 || len(s.st.Swarms) != 1 {
		t.Fatal("not archived at the start")
	}
}

func TestArchiveSameName(t *testing.T) {
	w := newWorld(t)
	x := closedSwarm("villa", w.now.Add(-5*time.Hour), w.now.Add(-4*time.Hour))
	y := closedSwarm("villa", w.now.Add(-3*time.Hour), w.now.Add(-2*time.Hour))
	y.Goal = "Second"
	w.s.st.Swarms = []*Swarm{x, y}
	w.save()
	if l := files(t, w.s); len(l) != 2 {
		t.Fatalf("files: %v", l)
	}
	for ref, want := range map[string]string{x.id(): x.id(), y.id(): y.id(), "villa": y.id()} { // a name: the latest
		var rc Recap
		if w.get("/office/historique/"+ref, &rc); rc.ID != want {
			t.Errorf("%s gives %s", ref, rc.ID)
		}
	}
	z := &Swarm{Name: "villa", Created: w.now.Add(-9 * time.Hour)}
	w.s.st.Swarms = append(w.s.st.Swarms, z)
	var rc Recap
	if w.get("/office/historique/villa", &rc); rc.ID != z.id() { // the one that runs first
		t.Errorf("running: %s", rc.ID)
	}
}

func TestArchiveFollowsTheJudge(t *testing.T) {
	w := newWorld(t)
	x := closedSwarm("villa", w.now.Add(-5*time.Hour), w.now.Add(-4*time.Hour))
	x.Auto = &Auto{Judge: &Judgement{SID: "j"}}
	w.s.st.Swarms = []*Swarm{x}
	w.save()
	before, _ := os.Stat(files(t, w.s)[0])
	w.save()
	if again, _ := os.Stat(files(t, w.s)[0]); !os.SameFile(before, again) {
		t.Error("written again without a change")
	}
	x.Auto.Judge.At, x.Auto.Judge.Summary = w.now, "Good work"
	w.save()
	b, _ := os.ReadFile(files(t, w.s)[0])
	var got Swarm
	if json.Unmarshal(b, &got); got.Auto.Judge.Summary != "Good work" {
		t.Errorf("archive: %s", b)
	}
}

func TestProblems(t *testing.T) {
	yes, no := Vote{Name: "Bo", Yes: true}, Vote{Name: "Bo", Why: "too dear"}
	change := []Reply{{ByName: "Al", Position: "concede", Change: "cheaper"}}
	obj := func(id int, kind, state string, r []Reply) *Objection {
		return &Objection{ID: id, Kind: kind, State: state, By: "b", ByName: "Bo", ToName: "Al", Replies: r}
	}
	vote := obj(6, "vote", stConceded, change)
	vote.Proposal = 1
	met := obj(7, "critique", stConceded, change)
	met.Criterion = 1
	w := &Swarm{Name: "x", Closed: time.Now(), Auto: &Auto{
		Criteria:   []string{"Works", "Cheap"},
		Objections: []*Objection{obj(1, "debat", stConceded, change), obj(2, "critique", stConceded, change), obj(3, "debat", stKept, nil), obj(4, "debat", stNoAnswer, nil), obj(5, "debat", stWithdrawn, change), vote, met, obj(8, "debat", stOpen, nil)},
		Faults:     []*Fault{{Text: "tmux died", N: 2}},
	}, Proposals: []*Proposal{
		{ID: 1, Status: "rejetée", Votes: map[string]Vote{"b": no}},
		{ID: 2, Status: "adoptée", Text: "new plan", ByName: "Al", Votes: map[string]Vote{"b": yes}},
		{ID: 3, End: true, Status: "adoptée", Report: []Check{{1, "atteint", "ran"}, {2, "partiel", "nearly"}}},
	}}
	want := map[int]string{1: solved, 2: partly, 3: unsolved, 4: unsolved, 5: solved, 6: solved, 7: solved, 8: unsolved}
	l := w.problems()
	for i, p := range l {
		if i > 0 && p.Status == unsolved && l[i-1].Status != unsolved {
			t.Error("the open ones come first")
		}
		switch p.Kind {
		case "objection":
			if p.Status != want[p.Objection] {
				t.Errorf("objection %d: %s", p.Objection, p.Status)
			}
			if p.Status == unsolved && p.Solution != "" {
				t.Errorf("objection %d has a made-up solution %q", p.Objection, p.Solution)
			}
		case "vote":
			if p.Status != solved || p.Next != 2 || p.Solution != "new plan" {
				t.Errorf("vote: %+v", p)
			}
		case "criterion":
			if p.Status != partly || p.Criterion != 2 || p.Solution != "" {
				t.Errorf("criterion: %+v", p)
			}
		}
	}
	if len(l) != 11 {
		t.Errorf("%d problems", len(l))
	}
	if row, _ := w.summary(); row.Solved != 5 || row.Partly != 2 || row.Open != 3 || row.State != "ended" {
		t.Errorf("summary: %+v", row)
	}
}

func TestOldSwarmWithoutAnything(t *testing.T) {
	w := newWorld(t)
	x := closedSwarm("old", w.now.Add(-5*time.Hour), w.now.Add(-4*time.Hour))
	x.Members, x.Goal, x.Auto = nil, "", &Auto{}
	w.s.st.Swarms = []*Swarm{x}
	w.save()
	var rc Recap
	if c := w.get("/office/historique/old", &rc); c != 200 || rc.Problems == nil || len(rc.Problems) != 0 || rc.State != "stopped" {
		t.Errorf("%d %+v", c, rc)
	}
}

func TestSearchTheHistory(t *testing.T) {
	w := newWorld(t)
	x := closedSwarm("résolution", w.now.Add(-5*time.Hour), w.now)
	x.Auto = &Auto{Objections: []*Objection{{ID: 1, Kind: "debat", State: stConceded, Text: "The roof leaks", Replies: []Reply{{Position: "concede", Change: "Zinc tiles"}}}}}
	w.s.st.Swarms = []*Swarm{x, closedSwarm("other", w.now.Add(-4*time.Hour), w.now)}
	w.save()
	for q, n := range map[string]int{"": 2, "RESOLUTION": 1, "roof%20zinc": 1, "villa": 2, "nothing": 0} {
		var rows []Summary
		if w.get("/office/historique?q="+q, &rows); len(rows) != n {
			t.Errorf("%q: %d rows", q, len(rows))
		}
	}
}
