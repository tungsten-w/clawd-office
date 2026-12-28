package office

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// The defects found by the review (RELECTURE.md): each test fails without
// its correction.

// built is a swarm whose first plan is adopted and carried out by the first
// member.
func built(t *testing.T, n, atOnce, turns int) *fixture {
	f := launched(t, n, atOnce, turns, nil)
	f.open()
	a := f.sw.Auto
	a.Planned, a.Loop = true, 2
	f.sw.push(&Request{Tasks: []NewTask{{Text: "plans"}}})
	x := f.sw.Tasks[0]
	x.By, x.ByName, x.Taken, x.Done, x.Result = f.key(0), "Alba", time.Now(), time.Now(), "plans.md"
	return f
}

// running: every turn given goes on, one more is asked for.
func (f *fixture) more(free int) []Turn {
	var on []string
	for _, p := range f.sw.Auto.Peers {
		if p.Running {
			on = append(on, `"`+p.SID+`"`)
		}
	}
	return f.ask(fmt.Sprintf(`{"libres":%d,"en_cours":[%s]}`, free, strings.Join(on, ","))).Turns
}

func TestOneMessageDoesNotWakeTheRoom(t *testing.T) { // A1
	for _, about := range []string{"", "Hugo"} {
		f := built(t, 20, 6, 300)
		for _, p := range f.sw.Auto.Peers {
			p.Review = 1 // examined
		}
		f.as(f.sids[1], "dire", fmt.Sprintf(`{"a":"essaim:villa","texte":"rien trouvé","envers":%q}`, about), 200)
		n, hugo := 0, false
		for range 40 {
			for _, x := range f.next(1) {
				if f.sw.peer("helium/"+x.SID).Doing == doDebate {
					n++
					hugo = hugo || x.Name == "Hugo"
				}
			}
		}
		if want := maxOnlookers; about == "" && n != want || about != "" && (!hugo || n > want+1) {
			t.Errorf("to %q: %d debate turns, Hugo %v", about, n, hugo)
		}
	}
	// Several places at once: the same limit.
	f := built(t, 20, 6, 300)
	for _, p := range f.sw.Auto.Peers {
		p.Review = 1
	}
	f.as(f.sids[1], "dire", `{"a":"essaim:villa","texte":"rien trouvé"}`, 200)
	if re := f.next(6); len(re) != maxOnlookers {
		t.Errorf("%d turns", len(re))
	}
	// Work in progress: nobody is invited to propose, nor critics to write.
	g := built(t, 5, 2, 100)
	g.sw.push(&Request{Tasks: []NewTask{{Text: "budget"}}})
	g.sw.Tasks[1].By = g.key(0)
	g.peer(0).Running = true
	g.as(g.sids[1], "dire", `{"a":"essaim:villa","texte":"et le vent ?"}`, 200)
	for _, x := range g.more(1) {
		if strings.Contains(x.Prompt, "essaim_proposer") || !strings.Contains(x.Prompt, "debate is moving") {
			t.Error(x.Prompt)
		}
	}
	h := built(t, 5, 2, 100)
	if re := h.next(1); len(re) != 1 || kinds(h, re)[0] != doReview || strings.Contains(re[0].Prompt, "(dire)") {
		t.Errorf("%+v", re)
	}
}

func TestOneMemberPerFreeTask(t *testing.T) { // A2
	f := built(t, 8, 6, 300)
	f.sw.push(&Request{Tasks: []NewTask{{Text: "budget"}}})
	n := 0
	for range 6 {
		for _, k := range kinds(f, f.more(1)) {
			if k == doTask {
				n++
			}
		}
	}
	if n != 1 {
		t.Errorf("%d members for one task", n)
	}
}

func TestDebateStartsByItself(t *testing.T) { // B1
	f := launched(t, 6, 6, 300, nil)
	f.open()
	if k := kinds(f, f.next(6)); len(k) != 6 || k[0] != doDebate || k[5] != doDebate {
		t.Errorf("%v", k)
	}
}

func TestFirstPlanDoesNotWaitForTheCeiling(t *testing.T) { // B2
	f := launched(t, 20, 6, 300, nil)
	f.open()
	a := f.sw.Auto
	f.as(f.sids[0], "essaim_objecter", `{"texte":"non","piste":2,"critere":1}`, 200)
	plan := `{"texte":"plan","piste":1,"taches":[{"texte":"x"}]}`
	a.Spent, a.Turns = map[string]int{"debat": 59}, 59
	f.as(f.sids[0], "essaim_proposer", plan, 422, "Basile to objection 1")
	a.Spent, a.Turns = map[string]int{"debat": 60}, 60
	f.as(f.sids[2], "essaim_objecter", `{"texte":"non","piste":1,"critere":1}`, 200) // still in the ceiling
	f.as(f.sids[0], "essaim_proposer", plan, 200)
}

func TestResultCriticizedAfterTheCeiling(t *testing.T) { // B3
	f := built(t, 5, 2, 100)
	f.sw.Auto.Spent, f.sw.Auto.Turns = map[string]int{"debat": 50}, 50
	f.as(f.sids[1], "essaim_objecter", `{"texte":"non","piste":1,"critere":1}`, 422, "debate time is over")
	f.as(f.sids[1], "essaim_objecter", `{"texte":"il manque la clim","tache":1,"critere":1}`, 200)
	if re := f.next(1); len(re) != 1 || re[0].SID != f.sids[0] || !strings.Contains(re[0].Prompt, "il manque la clim") {
		t.Errorf("%+v", re)
	}
}

func TestLimitGivesTheTurnBack(t *testing.T) { // B4, D7
	f := built(t, 5, 3, 100)
	re := f.next(3)
	if k := kinds(f, re); len(k) != 3 || k[0] != doReview {
		t.Fatal(k)
	}
	end := []string{}
	for _, x := range re {
		end = append(end, fmt.Sprintf(`{"sid":%q,"erreur":"limit","limite":true}`, x.SID))
	}
	if k := kinds(f, f.ask(`{"libres":3,"finis":[`+strings.Join(end, ",")+`]}`).Turns); len(k) != 3 || k[2] != doReview {
		t.Errorf("the reviews are lost: %v", k)
	}
	// A task one never finishes is free again, usage limits aside.
	g := built(t, 5, 1, 100)
	g.sw.push(&Request{Tasks: []NewTask{{Text: "budget"}}})
	x := g.sw.Tasks[1]
	x.By, x.ByName = g.key(1), "Basile"
	for i := range maxHold {
		re := g.next(1)
		if len(re) != 1 || re[0].SID != g.sids[1] || strings.Contains(re[0].Prompt, "last turn") != (i == maxHold-1) {
			t.Fatalf("%d %+v", i, re)
		}
		if i == 0 {
			g.ask(fmt.Sprintf(`{"finis":[{"sid":%q,"erreur":"limit","limite":true}]}`, g.sids[1]))
			if x.Tries != 0 {
				t.Error("a limit counts")
			}
			g.next(1)
		}
	}
	if g.next(1); x.By != "" {
		t.Errorf("still held: %+v", x)
	}
}

func TestLateObjectionKeepsTheVotes(t *testing.T) { // B5
	const end = `{"texte":"fini","fin":true,"bilan":[{"critere":1,"etat":"atteint","preuve":"a"},{"critere":2,"etat":"atteint","preuve":"b"},{"critere":3,"etat":"atteint","preuve":"c"}]}`
	f := built(t, 20, 6, 300)
	f.as(f.sids[1], "essaim_objecter", `{"texte":"non","tache":1,"critere":1}`, 200)
	f.as(f.sids[2], "essaim_proposer", end, 422, "Alba has to answer objection 1")
	f.as(f.sids[0], "essaim_repondre", `{"objection":1,"position":"refute","texte":"si"}`, 200)
	f.as(f.sids[2], "essaim_proposer", end, 200)
	f.as(f.sids[3], "essaim_objecter", `{"texte":"et la vue ?","tache":1,"critere":3}`, 200)
	for i := 3; i < 19; i++ {
		f.as(f.sids[i], "essaim_voter", `{"proposition":1,"pour":true}`, 200)
	}
	if p := f.sw.Proposals[0]; p.Status != "" || !f.sw.Closed.IsZero() {
		t.Fatalf("not before the answer: %q", p.Status)
	}
	f.as(f.sids[4], "essaim_objecter", `{"texte":"encore","tache":1,"critere":3}`, 422, "votes already")
	f.as(f.sids[0], "essaim_repondre", `{"objection":2,"position":"refute","texte":"vue.png"}`, 200)
	if f.sw.Closed.IsZero() {
		t.Errorf("17 votes lost: %q", f.sw.Proposals[0].Status)
	}
	// A silent target does not hold it.
	g := built(t, 2, 1, 100)
	g.as(g.sids[0], "essaim_proposer", end, 200)
	g.as(g.sids[1], "essaim_objecter", `{"texte":"et la vue ?","tache":1,"critere":3}`, 200)
	g.as(g.sids[1], "essaim_voter", `{"proposition":1,"pour":true}`, 200)
	for range maxAskTarget + 1 {
		g.next(1)
	}
	if g.sw.Closed.IsZero() {
		t.Error("held by a silent target")
	}
}

func TestBudgets(t *testing.T) { // B6, B7
	f := launched(t, 5, 2, 20, nil)
	if c, s := f.post("/office/essaims", map[string]any{"but": "b", "essaim": "v2", "nombre": 5, "modele": "haiku", "droits": "auto", "tours": 19, "ensemble": 1}); c != 422 || !strings.Contains(s, "20 for 5") {
		t.Error(c, s)
	}
	for _, x := range []struct{ max, turns, spent, cap int }{{300, 0, 0, 150}, {300, 120, 120, 150}, {300, 250, 0, 25}, {300, 90, 7, 109}} {
		a := &Auto{Max: x.max, Turns: x.turns, Spent: map[string]int{"debat": x.spent}}
		if got := a.debateCap(); got != x.cap {
			t.Errorf("%+v: %d", x, got)
		}
	}
}

func TestPauseKeepsItsReason(t *testing.T) { // C2
	f := launched(t, 2, 1, 8, nil)
	f.sw.Auto.Turns = 8
	f.next(1)
	why := f.sw.Auto.Why
	f.next(1)
	if !f.sw.Auto.Paused || why == "" || f.sw.Auto.Why != why {
		t.Errorf("%q then %q", why, f.sw.Auto.Why)
	}
}

func TestWhatIsShown(t *testing.T) { // C1, C3, A3, D1, D2, D4, D5
	f := launched(t, 3, 1, 100, nil)
	f.open()
	a := f.sw.Auto
	f.as(f.sids[0], "essaim_cadrer", `{"compris":"x","criteres":["a","b","c"]}`, 422, "frozen")
	f.as(f.sids[1], "dire", `{"a":"essaim:villa","texte":"compris","envers":"l'utilisateur"}`, 200)
	f.as(f.sids[1], "essaim_voir", `{}`, 200, "texte de la piste 3")
	f.sw.Proposals = []*Proposal{
		{ID: 1, Text: "le grand plan", Track: 1, Status: "adoptée"}, {ID: 2, Text: "petite correction", Track: 3, Status: "adoptée"}, {ID: 3, Text: "fini", End: true, Status: "adoptée"}}
	if v := f.sw.verdict(map[int]int{}); v["piste"] != 1 || v["pourquoi"] != "le grand plan" || !strings.Contains(fmt.Sprint(v["correctifs"]), "petite correction") {
		t.Errorf("%+v", v)
	}
	a.Planned = true
	f.sw.Proposals = f.sw.Proposals[:1]
	if s := f.as(f.sids[1], "essaim_voir", `{}`, 200, "texte de la piste 1", "texte de la piste 2", "piste 3"); strings.Contains(s, "texte de la piste 3") {
		t.Error("all the tracks in full:", s)
	}
	// The displayed work stays the task taken.
	f.sw.push(&Request{Tasks: []NewTask{{Text: "plans de la villa"}}})
	f.as(f.sids[1], "essaim_prendre", `{}`, 200)
	f.s.asked(&Request{Machine: "helium", SID: f.sids[1], Text: "You have task 1: carry it through, then finish it"})
	if w := f.s.st.Works[f.key(1)]; w == nil || !strings.HasPrefix(w.Text, "swarm villa, task 1") {
		t.Errorf("%+v", w)
	}
	// A vote against, for, against, for: one change of mind.
	g := launched(t, 5, 1, 100, nil)
	g.open()
	g.sw.Auto.Spent, g.sw.Auto.Turns = map[string]int{"debat": 50}, 50
	g.as(g.sids[0], "essaim_proposer", `{"texte":"plan","piste":1,"taches":[{"texte":"x"}]}`, 200)
	for _, yes := range []bool{false, true, false, true} {
		g.as(g.sids[1], "essaim_voter", fmt.Sprintf(`{"proposition":1,"pour":%v,"texte":"b","critere":1}`, yes), 200)
	}
	if g.sw.Auto.Changed != 1 {
		t.Error(g.sw.Auto.Changed)
	}
	o := &Objection{ID: 1, Kind: "vote", Proposal: 1, By: "a", To: "b", Turn: "a", State: stAnswered}
	if s := g.sw.replyPrompt(g.peer(0), []*Objection{o}); strings.Contains(s, "accepte") || !strings.Contains(s, "vote for proposal 1") {
		t.Error(s)
	}
}
