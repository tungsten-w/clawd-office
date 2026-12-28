package office

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

func (w *world) ask(q string) EngineReply {
	r := httptest.NewRequest("POST", "/office/moteur/villa", strings.NewReader(q))
	r.Header.Set(talk.Header, token)
	rec := httptest.NewRecorder()
	w.mux.ServeHTTP(rec, r)
	var re EngineReply
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &re) != nil {
		w.Fatal(rec.Code, rec.Body.String())
	}
	return re
}

func (w *world) as(sid, op, args string, code int, parts ...string) string {
	w.Helper()
	v := map[string]any{}
	json.Unmarshal([]byte(args), &v)
	v["machine"], v["sid"] = "helium", sid
	c, text := w.post("/office/op/"+op, v)
	if c != code {
		w.Errorf("%s %s: %d %s", op, args, c, text)
	}
	for _, p := range parts {
		if !strings.Contains(text, p) {
			w.Errorf("%s: no %q in\n%s", op, p, text)
		}
	}
	return text
}

func TestLaunchedSwarm(t *testing.T) {
	w := newWorld(t, "ada")
	view := w.s.View
	w.s.View = func() mesh.View { v := view(); v.Machines[0].Self = true; return v }
	started := 0
	w.s.Launch = func(string) error { started++; return nil }
	go1 := map[string]any{"but": "une villa climatisée", "essaim": "villa", "nombre": 5, "modele": "sonnet", "droits": "fichiers", "tours": 60, "ensemble": 2}
	for k, bad := range map[string]any{"but": " ", "essaim": "../x", "nombre": 50, "modele": "x; rm", "droits": "tout", "tours": 1, "ensemble": 0} {
		old := go1[k]
		go1[k] = bad
		if c, _ := w.post("/office/essaims", go1); c != 422 {
			t.Error("accepted:", k, bad, c)
		}
		go1[k] = old
	}
	if c, s := w.post("/office/essaims", go1); c != 204 || started != 1 {
		t.Fatal(c, s)
	}
	if c, _ := w.post("/office/essaims", go1); c != 422 {
		t.Error("twice")
	}
	sids := []string{}
	for _, p := range w.s.st.Swarms[0].Auto.Peers {
		sids = append(sids, p.SID)
	}
	// Two at a time, each member once before anybody speaks again.
	seen := map[string]bool{}
	run := `[]`
	for len(seen) < 5 {
		re := w.ask(`{"libres":1,"en_cours":` + run + `}`)
		if len(re.Turns) != 1 || seen[re.Turns[0].SID] || !strings.Contains(re.Turns[0].Rules, "une villa climatisée") {
			t.Fatalf("%+v", re)
		}
		seen[re.Turns[0].SID] = true
	}
	if re := w.ask(`{"libres":1,"en_cours":["` + sids[0] + `","` + sids[1] + `"]}`); len(re.Turns) != 0 {
		t.Error("more than two at once")
	}
	// The swarm keeps to itself.
	w.as(sids[0], "dire", `{"a":"ada","texte":"coucou"}`, 422)
	w.as(sids[0], "dire", `{"a":"tous","texte":"coucou"}`, 422)
	w.want("ada", "dire", `{"a":"Alba","texte":"coucou"}`, 422)
	w.want("ada", "essaim_rejoindre", `{"essaim":"villa"}`, 422)
	w.as(sids[0], "dire", `{"a":"essaim:villa","texte":"plutôt face au vent"}`, 200, "4 agents")
	if len(w.told) != 0 {
		t.Error("the engine wakes them, not a notice:", w.told)
	}
	// Nobody decides alone.
	w.as(sids[0], "essaim_ajouter", `{"taches":[{"texte":"x"}]}`, 422)
	w.as(sids[0], "essaim_fermer", `{}`, 422)
	w.as(sids[0], "essaim_proposer", `{"texte":"finissons","fin":true}`, 422)
	w.as(sids[0], "essaim_proposer", `{"texte":"mon plan","taches":[{"texte":"plans"},{"texte":"budget","apres":[1]}]}`, 200, "1 for")
	if re := w.ask(`{"libres":1}`); len(re.Turns) != 1 || re.Turns[0].SID == sids[0] || !strings.Contains(re.Turns[0].Prompt, "vote on: 1") {
		t.Errorf("a vote is due: %+v", re.Turns)
	}
	w.as(sids[1], "essaim_voter", `{"proposition":1,"pour":false}`, 422, "needs a reason")
	w.as(sids[1], "essaim_voter", `{"proposition":1,"pour":false,"texte":"et la clim ?"}`, 200, "1 against")
	w.as(sids[2], "essaim_voter", `{"proposition":1,"pour":true}`, 200)
	w.as(sids[2], "essaim_voter", `{"proposition":1,"pour":true}`, 200, "2 for") // still one voice
	w.as(sids[0], "essaim_prendre", `{}`, 200, "All tasks are done")
	w.as(sids[3], "essaim_proposer", `{"texte":"autre plan","taches":[{"texte":"x"}]}`, 422, "already being voted")
	w.as(sids[3], "essaim_voter", `{"proposition":1,"pour":true}`, 200)
	w.as(sids[4], "essaim_voter", `{"proposition":1,"pour":true}`, 200, "4 for, 1 against", "rejected") // one no is enough
	// Again, with the objection to solve, until all agree.
	for i := 0; ; i++ {
		re := w.ask(`{"libres":1}`)
		if len(re.Turns) == 1 && strings.Contains(re.Turns[0].Prompt, "Basile: et la clim ?") {
			break
		}
		if i == 40 {
			t.Fatalf("nobody is told the objections: %+v", re)
		}
	}
	w.as(sids[0], "essaim_proposer", `{"texte":"mon plan, avec clim","taches":[{"texte":"plans"},{"texte":"budget","apres":[1]}]}`, 200)
	all := func(n int) {
		w.Helper()
		for _, sid := range sids {
			if _, voted := w.s.st.Swarms[0].Proposals[n-1].Votes["helium/"+sid]; !voted {
				w.as(sid, "essaim_voter", fmt.Sprintf(`{"proposition":%d,"pour":true}`, n), 200)
			}
		}
	}
	all(2)
	w.as(sids[3], "essaim_voter", `{"proposition":2,"pour":true}`, 422)
	// Only as many members as free tasks.
	if re := w.ask(`{"libres":1}`); len(re.Turns) != 1 || !strings.Contains(re.Turns[0].Prompt, "are free") {
		t.Errorf("%+v", re.Turns)
	}
	w.as(sids[3], "essaim_prendre", `{}`, 200, "plans")
	if re := w.ask(`{"libres":1}`); len(re.Turns) != 1 || re.Turns[0].SID != sids[3] || !strings.Contains(re.Turns[0].Prompt, "task 1") {
		t.Errorf("the one with the task goes on: %+v", re.Turns)
	}
	w.as(sids[3], "essaim_finir", `{"resultat":"plans.md"}`, 200)
	w.as(sids[4], "essaim_prendre", `{}`, 200, "budget", "plans.md")
	w.as(sids[4], "essaim_finir", `{"resultat":"budget.md"}`, 200, "propose the end")
	// Quiet, not finished: one member is asked to move it on.
	if re := w.ask(`{"libres":1}`); len(re.Turns) != 1 || !strings.Contains(re.Turns[0].Prompt, "propose the end") {
		t.Errorf("%+v", re.Turns)
	}
	// The user has a word to say.
	w.post("/office/message", map[string]any{"a": "essaim:villa", "texte": "ajoutez une piscine"})
	if re := w.ask(`{"libres":1}`); len(re.Turns) != 1 || !strings.Contains(re.Turns[0].Prompt, "wrote to you") {
		t.Errorf("%+v", re.Turns)
	}
	// A second plan counts its own tasks from 1.
	w.as(sids[1], "essaim_proposer", `{"texte":"piscine","taches":[{"texte":"piscine"},{"texte":"relire","apres":[1]}]}`, 200)
	all(3)
	w.as(sids[3], "essaim_voir", `{}`, 200, "4. [waits for tasks 3]")
	for _, want := range []string{"piscine", "relire"} {
		w.as(sids[1], "essaim_prendre", `{}`, 200, want)
		w.as(sids[1], "essaim_finir", `{"resultat":"ok"}`, 200)
	}
	w.as(sids[0], "essaim_proposer", `{"texte":"ouvrez plans.md","fin":true}`, 200)
	for _, sid := range sids[1:4] {
		w.as(sid, "essaim_voter", `{"proposition":4,"pour":true}`, 200)
	}
	w.as(sids[4], "essaim_voter", `{"proposition":4,"pour":true}`, 200, "has finished") // the last one too
	if re := w.ask(`{"libres":1}`); !re.Closed || re.Stop || len(re.Turns) != 0 {
		t.Errorf("%+v", re)
	}
}

func TestSwarmLimits(t *testing.T) {
	w := newWorld(t)
	w.s.Launch = func(string) error { return nil }
	w.post("/office/essaims", map[string]any{"but": "b", "essaim": "villa", "nombre": 2, "modele": "haiku", "droits": "auto", "tours": 2, "ensemble": 1})
	w.ask(`{"libres":1}`)
	w.ask(`{"libres":1}`)
	if re := w.ask(`{"libres":1,"finis":[{"sid":"x","cout":0.5}]}`); !re.Paused || len(re.Turns) != 0 {
		t.Errorf("over the limit: %+v", re)
	}
	w.post("/office/essaims/villa/reprendre", nil)
	if re := w.ask(`{"libres":1}`); re.Paused || len(re.Turns) != 1 {
		t.Errorf("%+v", re)
	}
	// Errors in a row stop it, usage limits do not.
	for range 20 {
		w.ask(`{"finis":[{"sid":"x","erreur":"limit","limite":true}]}`)
	}
	if w.s.st.Swarms[0].Auto.Paused {
		t.Error("paused by a usage limit")
	}
	for range maxFails {
		w.ask(`{"finis":[{"sid":"x","erreur":"boum"}]}`)
	}
	if a := w.s.st.Swarms[0].Auto; !a.Paused || !strings.Contains(a.Why, "boum") || a.Cost != 0.5 {
		t.Errorf("%+v", a)
	}
	w.post("/office/essaims/villa/arreter", nil)
	if re := w.ask(`{}`); !re.Stop {
		t.Error("goes on")
	}
}

// A member that never votes does not hold the others forever, the objections
// reach the next author, and the end waits for what the user just said.
func TestSwarmGoesOn(t *testing.T) {
	w := newWorld(t, "ada")
	view := w.s.View
	w.s.View = func() mesh.View { v := view(); v.Machines[0].Self = true; return v }
	w.s.Launch = func(string) error { return nil }
	w.post("/office/essaims", map[string]any{"but": "b", "essaim": "villa", "nombre": 4, "modele": "haiku", "droits": "fichiers", "tours": 200, "ensemble": 1})
	sw := w.s.st.Swarms[0]
	var sids []string
	for _, p := range sw.Auto.Peers {
		sids = append(sids, p.SID)
		w.ask(`{"libres":1}`) // first turns
	}
	plan := func(who int) *Proposal {
		w.Helper()
		w.as(sids[who], "essaim_proposer", `{"texte":"plan","taches":[{"texte":"x"}]}`, 200)
		return sw.Proposals[len(sw.Proposals)-1]
	}
	yes := func(p *Proposal, who ...int) {
		w.Helper()
		for _, i := range who {
			w.as(sids[i], "essaim_voter", fmt.Sprintf(`{"proposition":%d,"pour":true}`, p.ID), 200)
		}
	}
	// One objects: whoever is woken next knows why.
	p := plan(0)
	yes(p, 1, 2)
	w.as(sids[3], "essaim_voter", `{"proposition":1,"pour":false,"texte":"trop cher"}`, 200, "rejected")
	w.as(sids[3], "dire", `{"a":"essaim:villa","texte":"parlons du prix"}`, 200)
	if re := w.ask(`{"libres":1}`); len(re.Turns) != 1 || !strings.Contains(re.Turns[0].Prompt, "trop cher") {
		t.Fatalf("no objections: %+v", re)
	}
	// The last one is asked, not while it runs, and then given up.
	p = plan(0)
	yes(p, 1, 2)
	for i := range maxAsked {
		re := w.ask(`{"libres":1}`)
		if len(re.Turns) != 1 || re.Turns[0].SID != sids[3] || p.Status != "" {
			t.Fatalf("%d: %+v %s", i, re, p.Status)
		}
		if i == 0 { // a usage limit is not a silence
			w.ask(`{"finis":[{"sid":"` + sids[3] + `","erreur":"limit","limite":true}]}`)
			if p.Asked["helium/"+sids[3]] != 0 {
				t.Error("counted", p.Asked)
			}
			w.ask(`{"libres":1}`)
		}
		w.ask(`{"en_cours":["` + sids[3] + `"]}`)
		if p.Status != "" {
			t.Fatal("settled during its turn")
		}
	}
	w.ask(`{}`)
	if p.Status != "adoptée" {
		t.Fatalf("still waiting: %+v", p)
	}
	w.as(sids[0], "essaim_prendre", `{}`, 200)
	w.as(sids[0], "essaim_finir", `{"resultat":"ok"}`, 200)
	// The user speaks during the vote on the end.
	w.as(sids[0], "essaim_proposer", `{"texte":"fini","fin":true}`, 200)
	p = sw.Proposals[2]
	w.s.st.Messages = append(w.s.st.Messages, &Message{ID: "u", To: "essaim:villa", Text: "et une piscine", Created: p.Created.Add(time.Second)})
	yes(p, 1, 2, 3)
	if p.Status != "remplacée" || !sw.Closed.IsZero() {
		t.Errorf("closed without hearing the user: %+v", p)
	}
	// Too few answer: it stops and says so, and can start again.
	p = plan(0)
	var re EngineReply
	for range 4 * maxAsked {
		if re = w.ask(`{"libres":1}`); re.Paused {
			break
		}
	}
	if !re.Paused || p.Status != "" || !strings.Contains(sw.Auto.Why, "do not vote") || p.Asked != nil {
		t.Errorf("%+v %+v %s", re, p, sw.Auto.Why)
	}
}
