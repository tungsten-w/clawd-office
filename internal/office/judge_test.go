package office

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/mesh"
)

// judged launches a swarm called villa and closes it as a vote does.
func judged(t *testing.T, w *world, n int) *Swarm {
	t.Helper()
	view := w.s.View
	w.s.View = func() mesh.View { v := view(); v.Machines[0].Self = true; return v }
	w.s.Launch = func(string) error { return nil }
	sw, err := w.s.launch(&launch{Name: "villa", Goal: "Une villa", Count: n, Max: 100, AtOnce: 2, Model: "sonnet", Rights: "fichiers"})
	if err != nil {
		t.Fatal(err)
	}
	return sw
}

func closeSwarm(w *world, sw *Swarm) {
	sw.Proposals = append(sw.Proposals, &Proposal{ID: 9, End: true, Status: "adoptée", Text: "Tout est prêt.", By: sw.Auto.Peers[0].Key, ByName: sw.Auto.Peers[0].Name})
	sw.Closed = w.s.now()
	sw.Auto.Judge = &Judgement{SID: "juge-sid"}
}

func verdict(sw *Swarm, points func(i int) int) string {
	notes := []map[string]any{}
	for i, p := range sw.Auto.Peers {
		notes = append(notes, map[string]any{"nom": p.Name, "points": points(i), "raison": "r" + p.Name, "conseil": "c" + p.Name})
	}
	b, _ := json.Marshal(map[string]any{"resume": "Bravo.", "notes": notes, "harnais": []any{map[string]any{"probleme": "lire ne rend rien", "preuve": "3 fois", "correction": "corriger lire", "consigne": "appeler deux fois"}}})
	return string(b)
}

func ended(sid, result, e string) string {
	b, _ := json.Marshal(map[string]any{"libres": 1, "finis": []any{map[string]any{"sid": sid, "cout": 0.5, "resultat": result, "erreur": e}}})
	return string(b)
}

func TestJudge(t *testing.T) {
	w := newWorld(t, "ada")
	sw := judged(t, w, 8)
	home := t.TempDir()
	w.s.Claude = home
	os.MkdirAll(filepath.Join(home, "projects", "x"), 0o755)
	p := sw.Auto.Peers
	os.WriteFile(filepath.Join(home, "projects", "x", p[1].SID+".jsonl"), []byte(
		`{"type":"assistant","uuid":"u1","timestamp":"2026-12-28T10:00:00Z","message":{"content":[{"type":"tool_use","id":"c1","name":"mcp__clawd-office__lire","input":{}}]}}`+"\n"+
			`{"type":"user","uuid":"u2","timestamp":"2026-12-28T10:00:01Z","message":{"content":[{"type":"tool_result","tool_use_id":"c1","is_error":true,"content":[{"type":"text","text":"the office is not answering"}]}]}}`+"\n"), 0o644)
	sw.Auto.Opened, sw.Auto.Understood = w.s.now(), "ok"
	w.as(p[2].SID, "essaim_signaler", `{"texte":"Write refuse mon dossier"}`, 200, "Noted")
	sw.Tasks = []*Task{{ID: 1, Text: "plan", By: p[0].Key, ByName: p[0].Name, Taken: w.s.now(), Done: w.s.now(), Result: "plan.md écrit"}}
	closeSwarm(w, sw)

	// The last turn ends first; then the judge, alone, with everything.
	if re := w.ask(`{"libres":1,"en_cours":["` + p[3].SID + `"]}`); re.Closed || re.Stop || len(re.Turns) != 0 {
		t.Fatalf("%+v", re)
	}
	re := w.ask(`{"libres":1}`)
	if re.Closed || len(re.Turns) != 1 || re.Turns[0].SID != "juge-sid" || re.Turns[0].Schema == "" {
		t.Fatalf("%+v", re)
	}
	for _, want := range []string{"plan.md écrit", "Write refuse mon dossier", "the office is not answering", "Une villa", "Tout est prêt", "8 members"} {
		if !strings.Contains(re.Turns[0].Prompt, want) {
			t.Errorf("the judge is not told: %s", want)
		}
	}
	if !json.Valid([]byte(re.Turns[0].Schema)) {
		t.Error("schema")
	}
	if re := w.ask(`{"libres":1,"en_cours":["juge-sid"]}`); re.Closed || len(re.Turns) != 0 {
		t.Fatalf("twice: %+v", re)
	}
	// The judge is still at work: another swarm starts all the same, and the
	// points of this one still come.
	during, err := w.s.launch(&launch{Name: "during", Goal: "x", Count: 4, Max: 100, AtOnce: 1, Model: "haiku", Rights: "auto"})
	if err != nil {
		t.Fatal("held back by the judge: ", err)
	}
	if during.Auto.Judge != nil {
		t.Error("a new swarm has its own judge, at its end")
	}
	during.Closed = w.s.now()
	// Somebody is missing: it is asked again, and told why.
	bad := verdict(&Swarm{Auto: &Auto{Peers: p[1:]}}, func(int) int { return 5 })
	w.ask(ended("juge-sid", bad, ""))
	if len(w.s.st.Careers) != 0 {
		t.Fatal("applied an incomplete answer")
	}
	re = w.ask(`{"libres":1}`)
	if len(re.Turns) != 1 || !strings.Contains(re.Turns[0].Prompt, p[0].Name+" has no points") {
		t.Fatalf("%+v", re)
	}
	good := verdict(sw, func(i int) int { return 90 - 10*i })
	if re := w.ask(ended("juge-sid", good, "")); !re.Closed || len(re.Turns) != 0 {
		t.Fatalf("%+v", re)
	}
	w.ask(ended("juge-sid", good, "")) // the engine says it again: nothing counts twice
	j := sw.Auto.Judge
	fates := ""
	for _, n := range j.Notes {
		fates += n.Fate[:1]
	}
	if fates != "ppkkkkoo" || len(w.s.st.Careers) != 8 || w.s.st.Careers[0].Points != 90 || w.s.st.Careers[0].Swarms != 1 || len(w.s.st.Troubles) != 1 {
		t.Fatal(fates, w.s.st.Careers, w.s.st.Troubles)
	}
	kinds := map[string]int{}
	for _, e := range w.s.history(sw) {
		kinds[e.Kind]++
	}
	if kinds[evJudge] != 1 || kinds[evFire] != 2 || kinds[evFault] != 1 {
		t.Error(kinds)
	}

	// The next one: the two last are out, the best are first and know why.
	next, err := w.s.launch(&launch{Name: "b", Goal: "x", Count: 8, Max: 100, AtOnce: 1, Model: "haiku", Rights: "auto"})
	if err != nil {
		t.Fatal(err)
	}
	q := next.Auto.Peers
	if q[0].Name != p[0].Name || q[0].Level != 1 || len(next.Members) != 8 {
		t.Fatalf("%+v", q[0])
	}
	seen := map[string]bool{}
	for _, m := range q {
		if m.Name == p[6].Name || m.Name == p[7].Name || seen[m.Name] || seen[m.Angle] {
			t.Error("came back, or twice:", m.Name)
		}
		seen[m.Name], seen[m.Angle] = true, true
	}
	for _, want := range []string{"c" + p[0].Name, "1 promotion", "appeler deux fois", "essaim_signaler"} {
		if r := next.rules(q[0]); !strings.Contains(r, want) {
			t.Errorf("rules: no %q", want)
		}
	}
	if r := next.rules(q[7]); strings.Contains(r, "advice to you") {
		t.Error("a newcomer has a past")
	}
	if c, _ := w.post("/office/harnais/1/resolu", nil); c != 204 || len(w.s.hints()) != 0 {
		t.Error("solved", c)
	}
}

func TestJudgeFails(t *testing.T) {
	w := newWorld(t, "ada")
	sw := judged(t, w, 3)
	path := "/office/essaims/villa/juger"
	if c, _ := w.post(path, nil); c != 422 {
		t.Error("judged while it works", c)
	}
	closeSwarm(w, sw)
	w.ask(`{"libres":1}`)
	for range 5 { // a usage limit is not a try
		w.ask(`{"finis":[{"sid":"juge-sid","erreur":"usage limit reached","limite":true}]}`)
		if re := w.ask(`{"libres":1}`); len(re.Turns) != 1 {
			t.Fatalf("%+v", re)
		}
	}
	for range 2 {
		w.ask(ended("juge-sid", "", "boum"))
		w.ask(`{"libres":1}`)
	}
	if re := w.ask(ended("juge-sid", "", "boum")); !re.Closed || sw.judgeState() != "failed" {
		t.Fatalf("%+v %s", re, sw.judgeState())
	}
	if c, s := w.post(path, nil); c != 204 || sw.judgeState() != "work" {
		t.Fatal(c, s)
	}
	re := w.ask(`{"libres":1}`)
	w.ask(ended(re.Turns[0].SID, verdict(sw, func(i int) int { return i }), ""))
	for _, n := range sw.Auto.Judge.Notes {
		if n.Fate == fateOut {
			t.Error("a team of three lost", n.Name)
		}
	}
	if c, _ := w.post(path, nil); c != 409 {
		t.Error("judged twice", c)
	}
}

// Swarm after swarm, there is always somebody left, all different.
func TestRecruits(t *testing.T) {
	s := &Service{}
	s.now = time.Now
	for round := range 40 {
		l := s.recruits(maxPeers)
		names, angles := map[string]bool{}, map[string]bool{}
		for _, p := range l {
			names[p.Name], angles[p.Angle] = true, true
		}
		if len(l) != maxPeers || len(names) != maxPeers || len(angles) != maxPeers {
			t.Fatal(round, len(l), len(names), len(angles))
		}
		w := &Swarm{Name: fmt.Sprint("e", round), Auto: &Auto{Peers: l, Judge: &Judgement{}}}
		if err := s.sentence(w, verdict(w, func(i int) int { return i })); err != nil {
			t.Fatal(err)
		}
	}
}

func TestSilentEngine(t *testing.T) {
	w := newWorld(t, "ada")
	sw := judged(t, w, 3)
	now := w.s.now()
	w.s.now = func() time.Time { return now }
	w.s.born = now.Add(-time.Hour)
	w.ask(`{}`)
	now = now.Add(time.Minute)
	w.ask(`{}`)
	if len(sw.Auto.Faults) != 0 {
		t.Fatal("too early")
	}
	now = now.Add(5 * time.Minute)
	w.ask(`{}`)
	if len(sw.Auto.Faults) != 1 {
		t.Fatal(sw.Auto.Faults)
	}
}
