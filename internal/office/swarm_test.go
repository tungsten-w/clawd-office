package office

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"slices"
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
	for k, bad := range map[string]any{"but": " ", "essaim": "../x", "nombre": 50, "modele": "x; rm", "droits": "tout", "tours": 1, "ensemble": 61} {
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
	w.s.st.Swarms[0].Auto.Debate = 0 // the first turns as before the debate rules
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
	w.as(sids[3], "essaim_voter", `{"proposition":1,"pour":true}`, 200, "3 for, 1 against")
	// Two thirds win, but the author answers the objection first.
	w.as(sids[4], "essaim_voter", `{"proposition":1,"pour":true}`, 200, "4 for, 1 against", "answers the objections first")
	if re := w.ask(`{"libres":1}`); len(re.Turns) != 1 || re.Turns[0].SID != sids[0] || !strings.Contains(re.Turns[0].Prompt, "et la clim ?") {
		t.Fatalf("the author does not get the objection: %+v", re.Turns)
	}
	w.as(sids[1], "essaim_repondre", `{"objection":1,"position":"refute","texte":"x"}`, 422, "Alba's turn")
	w.as(sids[0], "essaim_repondre", `{"objection":1,"position":"refute","texte":"la clim est dans les plans"}`, 200)
	if p := w.s.st.Swarms[0].Proposals[0]; p.Status != "adoptée" {
		t.Fatalf("%+v", p)
	}
	all := func(n int) {
		w.Helper()
		p := w.s.st.Swarms[0].Proposals[n-1]
		for _, sid := range sids {
			if _, voted := p.Votes["helium/"+sid]; !voted && p.Status == "" {
				w.as(sid, "essaim_voter", fmt.Sprintf(`{"proposition":%d,"pour":true}`, n), 200)
			}
		}
	}
	w.as(sids[3], "essaim_voter", `{"proposition":1,"pour":true}`, 422, "already adopted")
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
	// The debate stays open after the plan, once per loop; then, quiet and
	// not finished, one member is asked to move it on.
	for i := 0; ; i++ {
		re := w.ask(`{"libres":1}`)
		if len(re.Turns) == 1 && strings.Contains(re.Turns[0].Prompt, "propose the end") {
			break
		}
		if i == 8 || len(re.Turns) != 1 {
			t.Fatalf("nobody moves it on: %+v", re.Turns)
		}
	}
	// The user has a word to say.
	w.post("/office/message", map[string]any{"a": "essaim:villa", "texte": "ajoutez une piscine"})
	if re := w.ask(`{"libres":1}`); len(re.Turns) != 1 || !strings.Contains(re.Turns[0].Prompt, "wrote to you") {
		t.Errorf("%+v", re.Turns)
	}
	// A second plan counts its own tasks from 1.
	w.as(sids[1], "essaim_proposer", `{"texte":"piscine","taches":[{"texte":"piscine"},{"texte":"relire","apres":[1]}]}`, 200)
	all(2)
	w.as(sids[3], "essaim_voir", `{}`, 200, "4. [waits for tasks 3]")
	for _, want := range []string{"piscine", "relire"} {
		w.as(sids[1], "essaim_prendre", `{}`, 200, want)
		w.as(sids[1], "essaim_finir", `{"resultat":"ok"}`, 200)
	}
	w.as(sids[0], "essaim_proposer", `{"texte":"ouvrez plans.md","fin":true}`, 200)
	for _, sid := range sids[1:4] {
		w.as(sid, "essaim_voter", `{"proposition":3,"pour":true}`, 200)
	}
	w.as(sids[4], "essaim_voter", `{"proposition":3,"pour":true}`, 200, "has finished")                      // up to 6 members, the end needs all
	if re := w.ask(`{"libres":1}`); re.Closed || re.Stop || len(re.Turns) != 1 || re.Turns[0].Schema == "" { // then the judge
		t.Errorf("%+v", re)
	}
}

func TestSwarmLimits(t *testing.T) {
	w := newWorld(t)
	w.s.Launch = func(string) error { return nil }
	w.post("/office/essaims", map[string]any{"but": "b", "essaim": "villa", "nombre": 2, "modele": "haiku", "droits": "auto", "tours": 8, "ensemble": 1})
	for range 8 {
		w.ask(`{"libres":1}`)
	}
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

// --- the debate (CONTRAT.md §10): each test fails if its rule is removed.

type fixture struct {
	*world
	sw   *Swarm
	sids []string
}

func launched(t *testing.T, n, atOnce, turns int, extra map[string]any) *fixture {
	w := newWorld(t, "ada")
	view := w.s.View
	w.s.View = func() mesh.View { v := view(); v.Machines[0].Self = true; return v }
	w.s.Launch = func(string) error { return nil }
	q := map[string]any{"but": "une villa climatisée", "essaim": "villa", "nombre": n, "modele": "haiku", "droits": "fichiers", "tours": turns, "ensemble": atOnce}
	for k, v := range extra {
		q[k] = v
	}
	if c, s := w.post("/office/essaims", q); c != 204 {
		t.Fatal(c, s)
	}
	f := &fixture{world: w, sw: w.s.st.Swarms[0]}
	for _, p := range f.sw.Auto.Peers {
		f.sids = append(f.sids, p.SID)
	}
	return f
}

func (f *fixture) key(i int) string { return "helium/" + f.sids[i] }
func (f *fixture) peer(i int) *Peer { return f.sw.Auto.Peers[i] }

// next: the turns in progress have ended, start up to free new ones.
func (f *fixture) next(free int) []Turn { return f.ask(fmt.Sprintf(`{"libres":%d}`, free)).Turns }

// open frames the goal and gives every member a track: the debate starts.
func (f *fixture) open() {
	f.Helper()
	f.as(f.sids[0], "essaim_cadrer", `{"compris":"une villa fraîche l'été","criteres":["fraîche sans clim bruyante","coût sous 300 k€","belle"]}`, 200)
	for i, sid := range f.sids {
		f.as(sid, "essaim_piste", fmt.Sprintf(`{"titre":"piste %d","texte":"texte de la piste %d"}`, i+1, i+1), 200)
	}
	if f.sw.sealed() {
		f.Fatal("still sealed")
	}
}

func (f *fixture) obj(n int) *Objection { return f.sw.Auto.objection(n) }

func kinds(f *fixture, turns []Turn) (out []string) {
	for _, t := range turns {
		for _, p := range f.sw.Auto.Peers {
			if p.SID == t.SID {
				out = append(out, p.Doing)
			}
		}
	}
	return
}

// Rule 1: one member frames the goal, alone; silence does not block it.
func TestFraming(t *testing.T) {
	f := launched(t, 6, 6, 100, nil)
	if re := f.next(6); len(re) != 1 || kinds(f, re)[0] != doFrame {
		t.Fatalf("one framer: %v", kinds(f, re))
	}
	if re := f.ask(`{"libres":5,"en_cours":["` + f.sids[0] + `"]}`); len(re.Turns) != 0 {
		t.Error("another one while it frames")
	}
	f.as(f.sids[1], "essaim_cadrer", `{"compris":"x","criteres":["a","b"]}`, 422, "3 to 5")
	f.as(f.sids[1], "essaim_piste", `{"titre":"t","texte":"x"}`, 422, "being framed")
	for range maxFrame - 1 { // the framer is silent: another takes its place
		if re := f.next(1); len(re) != 1 || kinds(f, re)[0] != doFrame || re[0].SID == f.sids[0] {
			t.Fatalf("%v", kinds(f, re))
		}
	}
	re := f.next(6)
	if a := f.sw.Auto; a.Understood != f.sw.Goal || len(a.Criteria) != 1 || len(re) != 6 || kinds(f, re)[0] != doTrack {
		t.Fatalf("no way out: %+v %v", a.Criteria, kinds(f, re))
	}
	// The user's criteria are nobody else's to change.
	g := launched(t, 3, 1, 30, map[string]any{"criteres": "fraîche\n\n  sobre  \n"})
	g.as(g.sids[0], "essaim_cadrer", `{"compris":"x","criteres":["a","b","c"]}`, 422, "nobody changes them")
	g.as(g.sids[0], "essaim_cadrer", `{"compris":"une villa fraîche"}`, 200)
	if a := g.sw.Auto; strings.Join(a.Criteria, "|") != "fraîche|sobre" || !a.UserCriteria || a.Understood != "une villa fraîche" {
		t.Errorf("%+v", a)
	}
	g.as(g.sids[1], "essaim_cadrer", `{"compris":"autre"}`, 422, "frozen")
	if c, _ := g.post("/office/essaims", map[string]any{"but": "b", "essaim": "v2", "nombre": 2, "modele": "haiku", "droits": "auto", "tours": 9, "ensemble": 1, "criteres": strings.Repeat("c\n", maxCriteria+1)}); c != 422 {
		t.Error("too many criteria", c)
	}
}

// Rule 2: the tracks are written before reading the others.
func TestSealedTracks(t *testing.T) {
	f := launched(t, 3, 3, 100, nil)
	f.as(f.sids[0], "essaim_cadrer", `{"compris":"villa","criteres":["a","b","c"]}`, 200)
	re := f.next(3)
	if k := kinds(f, re); len(k) != 3 || k[0] != doTrack {
		t.Fatalf("%v", k)
	}
	for _, x := range re {
		if strings.Contains(strings.ToLower(x.Prompt), "read") {
			t.Error("a sealed track turn tells to read the others:", x.Prompt)
		}
	}
	f.as(f.sids[0], "essaim_piste", `{"titre":"puits canadien","texte":"secret zéro"}`, 200, "sealed")
	f.as(f.sids[1], "essaim_piste", `{"titre":"brise-soleil","texte":"secret un"}`, 200)
	v := f.sw.debateView(f.key(0))
	if !strings.Contains(v, "2 tracks sealed") || !strings.Contains(v, "secret zéro") || strings.Contains(v, "secret un") || strings.Contains(v, "brise-soleil") {
		t.Errorf("seen through the seal:\n%s", v)
	}
	f.as(f.sids[0], "essaim_objecter", `{"texte":"non","piste":2,"critere":1}`, 422, "sealed")
	f.as(f.sids[0], "essaim_proposer", `{"texte":"p","piste":1,"taches":[{"texte":"x"}]}`, 422, "sealed")
	// The third one stays silent: after its turns, the tracks open anyway.
	if re := f.next(3); len(re) != 1 || re[0].SID != f.sids[2] {
		t.Fatalf("%+v", re)
	}
	f.ask(`{}`)
	if f.sw.sealed() || f.peer(0).Backs != 1 || f.peer(1).Backs != 2 {
		t.Fatalf("not opened: %+v", f.sw.Auto)
	}
	if v := f.sw.debateView(f.key(2)); !strings.Contains(v, "secret un") || !strings.Contains(v, "backed by 1") {
		t.Errorf("%s", v)
	}
}

// Rule 3: the register; one open objection per author; a vote against is one.
func TestRegister(t *testing.T) {
	f := launched(t, 3, 1, 100, nil)
	f.open()
	f.as(f.sids[0], "essaim_objecter", `{"texte":"trop cher","piste":2}`, 422, "criterion")
	f.as(f.sids[0], "essaim_objecter", `{"texte":"trop cher","piste":2,"envers":"Chloé","critere":2}`, 422, "exactly one")
	f.as(f.sids[0], "essaim_objecter", `{"texte":"trop cher","piste":1,"critere":2}`, 422, "yourself")
	f.as(f.sids[0], "essaim_objecter", `{"texte":"x","envers":"Zoé","critere":2}`, 422, "Basile, Chloé")
	f.as(f.sids[0], "essaim_objecter", `{"texte":"`+strings.Repeat("x", maxPiece+1)+`","piste":2,"critere":2}`, 422, "too long")
	f.as(f.sids[0], "essaim_objecter", `{"texte":"trop cher","piste":2,"critere":2}`, 200, "Objection 1", "Basile")
	if o := f.obj(1); o.To != f.key(1) || o.Turn != f.key(1) || o.State != stOpen || o.Kind != "debat" {
		t.Fatalf("%+v", o)
	}
	if m := f.s.st.Messages[len(f.s.st.Messages)-1]; m.Objection != 1 || m.Tone != "objection" || m.About != "Basile" {
		t.Errorf("no copy for the others: %+v", m)
	}
	f.as(f.sids[0], "essaim_objecter", `{"texte":"et laid","envers":"chl","critere":3}`, 422, "one at a time")
	f.as(f.sids[1], "essaim_repondre", `{"objection":1,"position":"concede","texte":"oui"}`, 422, "change")
	f.as(f.sids[1], "essaim_repondre", `{"objection":1,"position":"concede","texte":"oui","change":"on retire la piscine"}`, 200, "concedee")
	f.as(f.sids[0], "essaim_objecter", `{"texte":"et laid","envers":"chl","critere":3}`, 200, "Objection 2", "Chloé")
	f.as(f.sids[2], "essaim_repondre", `{"objection":2,"position":"refute","texte":"c'est beau"}`, 200)
	f.as(f.sids[1], "essaim_proposer", `{"texte":"plan","piste":2,"taches":[{"texte":"x"}]}`, 200)
	f.as(f.sids[2], "essaim_voter", `{"proposition":1,"pour":false,"texte":"trop cher"}`, 422, "criterion")
	f.as(f.sids[2], "essaim_voter", `{"proposition":1,"pour":false,"texte":"trop cher","critere":2}`, 200)
	f.as(f.sids[2], "essaim_voter", `{"proposition":1,"pour":false,"texte":"vraiment trop cher","critere":2}`, 200)
	var votes []*Objection
	for _, o := range f.sw.Auto.Objections {
		if o.Kind == "vote" {
			votes = append(votes, o)
		}
	}
	if len(votes) != 1 || votes[0].To != f.key(1) || votes[0].Text != "vraiment trop cher" || votes[0].Proposal != 1 {
		t.Fatalf("%+v", votes)
	}
	f.as(f.sids[2], "essaim_voter", `{"proposition":1,"pour":true}`, 422, "what made you change")
	f.as(f.sids[2], "essaim_voter", `{"proposition":1,"pour":true,"texte":"le devis m'a convaincue"}`, 200)
	if votes[0].State != stWithdrawn || f.sw.Proposals[0].Status != "adoptée" || f.peer(2).Backs != 2 {
		t.Errorf("%+v %s", votes[0], f.sw.Proposals[0].Status)
	}
}

// Rule 4: the right to answer comes before the vote, all at once.
func TestRightToAnswer(t *testing.T) {
	f := launched(t, 4, 1, 200, nil)
	f.open()
	f.sw.Auto.Planned = true // a plan was already adopted: no lock
	f.as(f.sids[1], "essaim_proposer", `{"texte":"plan","piste":2,"taches":[{"texte":"x"}]}`, 200)
	for i := 1; i <= 3; i++ {
		f.as(f.sids[i], "essaim_objecter", fmt.Sprintf(`{"texte":"attaque %d","piste":1,"critere":1}`, i), 200)
	}
	re := f.next(1)
	if len(re) != 1 || re[0].SID != f.sids[0] || kinds(f, re)[0] != doReply {
		t.Fatalf("attacked and voting: the answer first: %v %+v", kinds(f, re), re)
	}
	for i := 1; i <= 3; i++ {
		if !strings.Contains(re[0].Prompt, fmt.Sprintf("attaque %d", i)) {
			t.Error("not all at once:", re[0].Prompt)
		}
	}
	f.as(f.sids[0], "essaim_repondre", `{"objection":1,"position":"accepte","texte":"x","change":"y"}`, 422, "target")
	f.as(f.sids[0], "essaim_repondre", `{"objection":1,"position":"refute","texte":"non"}`, 200)
	f.as(f.sids[1], "essaim_repondre", `{"objection":1,"position":"esquive","texte":"tu n'as pas répondu"}`, 200)
	f.as(f.sids[0], "essaim_repondre", `{"objection":1,"position":"contre","texte":"alors ceci"}`, 200)
	f.as(f.sids[1], "essaim_repondre", `{"objection":1,"position":"esquive","texte":"encore"}`, 422, "already")
	// After three answers of the target, it stops.
	o := f.obj(3)
	for i := range maxExchanges {
		f.as(f.sids[0], "essaim_repondre", `{"objection":3,"position":"refute","texte":"non"}`, 200)
		if i < maxExchanges-1 {
			f.as(f.sids[3], "essaim_repondre", `{"objection":3,"position":"replique","texte":"si"}`, 200)
		}
	}
	if o.Turn != "" || o.State != stKept {
		t.Errorf("endless duel: %+v", o)
	}
	// Objection 2 is never answered: two turns, then it no longer blocks.
	for i := 0; i < 12 && f.obj(2).State == stOpen; i++ {
		f.next(1)
	}
	if o := f.obj(2); o.State != stNoAnswer || o.Turn != "" || f.sw.Auto.blocking() == o {
		t.Errorf("%+v", o)
	}
}

// Rule 5: at most half the places answer; the one with a task keeps it.
func TestSpeakingTime(t *testing.T) {
	f := launched(t, 6, 6, 300, nil)
	f.open()
	for i := range 5 {
		f.as(f.sids[i], "essaim_objecter", fmt.Sprintf(`{"texte":"non","piste":%d,"critere":1}`, i+2), 200)
	}
	re := f.next(6)
	n := 0
	for _, k := range kinds(f, re) {
		if k == doReply {
			n++
		}
	}
	if n != 3 {
		t.Errorf("%d replies at once, %v", n, kinds(f, re))
	}
	running := []string{}
	for _, x := range re {
		running = append(running, `"`+x.SID+`"`)
	}
	if re := f.ask(`{"libres":3,"en_cours":[` + strings.Join(running, ",") + `]}`); slices.Contains(kinds(f, re.Turns), doReply) {
		t.Error("more replies while three run")
	}
	// One place only: the answer still goes.
	g := launched(t, 2, 1, 100, nil)
	g.open()
	g.as(g.sids[0], "essaim_objecter", `{"texte":"non","piste":2,"critere":1}`, 200)
	if re := g.next(1); len(re) != 1 || kinds(g, re)[0] != doReply {
		t.Errorf("%v", kinds(g, re))
	}
	// The one with a task: the attack is in its prompt.
	g.sw.Auto.Planned = true
	g.sw.push(&Request{Tasks: []NewTask{{Text: "plans"}}})
	g.sw.Tasks[0].By, g.sw.Tasks[0].ByName = g.key(1), "Basile"
	g.ask(`{}`)
	if re := g.next(1); len(re) != 1 || re[0].SID != g.sids[1] || kinds(g, re)[0] != doTask || !strings.Contains(re[0].Prompt, "non") || !strings.Contains(re[0].Prompt, "task 1") {
		t.Errorf("%v %+v", kinds(g, re), re)
	}
}

// Rule 6: the start of demo-village, a plan at once, is refused.
func TestNoPlanBeforeClash(t *testing.T) {
	f := launched(t, 5, 2, 100, nil)
	f.as(f.sids[0], "essaim_proposer", `{"texte":"plan","taches":[{"texte":"x"}]}`, 422, "sealed")
	f.open()
	f.as(f.sids[0], "essaim_proposer", `{"texte":"plan","piste":1,"taches":[{"texte":"x"}]}`, 422, "no clash yet")
	f.as(f.sids[1], "essaim_objecter", `{"texte":"non","piste":1,"critere":1}`, 200)
	f.as(f.sids[0], "essaim_proposer", `{"texte":"plan","piste":1,"taches":[{"texte":"x"}]}`, 422, "Alba to objection 1")
	f.as(f.sids[0], "essaim_repondre", `{"objection":1,"position":"refute","texte":"si"}`, 200)
	f.as(f.sids[0], "essaim_proposer", `{"texte":"plan","taches":[{"texte":"x"}]}`, 422, "which track")
	f.as(f.sids[0], "essaim_proposer", `{"texte":"plan","piste":1,"taches":[{"texte":"x"}]}`, 200)
	// Over the debate ceiling, the lock goes.
	g := launched(t, 5, 2, 20, nil)
	g.open()
	g.sw.Auto.Spent = map[string]int{"debat": g.sw.Auto.debateCap()}
	g.as(g.sids[0], "essaim_proposer", `{"texte":"plan","piste":1,"taches":[{"texte":"x"}]}`, 200)
}

// Rule 7: one debate ceiling, half of the turns; no limit of 4 by member.
func TestDebateCeiling(t *testing.T) {
	f := launched(t, 3, 1, 20, nil)
	f.open()
	a := f.sw.Auto
	if a.debateCap() != 10 {
		t.Fatal(a.debateCap())
	}
	f.as(f.sids[1], "dire", `{"a":"essaim:villa","texte":"et le vent ?"}`, 200)
	p := f.peer(0)
	p.Talks, p.Turns = 4, 4
	f.sw.Auto.AtOnce = 3
	if re := f.next(3); len(re) != 3 || re[2].SID != f.sids[0] || kinds(f, re)[2] != doDebate {
		t.Fatalf("a fifth debate turn is refused: %v", kinds(f, re))
	}
	f.as(f.sids[0], "essaim_objecter", `{"texte":"non","piste":2,"critere":1}`, 200)
	f.as(f.sids[1], "essaim_repondre", `{"objection":1,"position":"refute","texte":"si"}`, 200)
	f.as(f.sids[2], "essaim_objecter", `{"texte":"non","piste":1,"critere":1}`, 200)
	f.as(f.sids[0], "essaim_proposer", `{"texte":"plan","piste":1,"taches":[{"texte":"x"}]}`, 422) // objection 2 blocks
	a.Spent["debat"] = 10
	re := f.next(3)
	if o := f.obj(2); o.State != stLate {
		t.Errorf("%+v", o)
	}
	if slices.Contains(kinds(f, re), doDebate) || slices.Contains(kinds(f, re), doReply) {
		t.Errorf("debate after the ceiling: %v", kinds(f, re))
	}
	f.as(f.sids[1], "essaim_objecter", `{"texte":"non","piste":1,"critere":1}`, 422, "vote against")
	f.as(f.sids[0], "essaim_proposer", `{"texte":"plan","piste":1,"taches":[{"texte":"x"}]}`, 200)
	if re := f.next(3); len(re) == 0 || !slices.Contains(kinds(f, re), doVote) {
		t.Errorf("votes go on: %v", kinds(f, re))
	}
	// The user is always heard.
	f.post("/office/message", map[string]any{"a": "essaim:villa", "texte": "plus vite"})
	if re := f.next(3); !slices.Contains(kinds(f, re), doDebate) {
		t.Errorf("%v", kinds(f, re))
	}
}

// Rule 8: two thirds for a plan, 85 % for the end, silent members aside.
func TestThresholds(t *testing.T) {
	for n, want := range map[int][2]int{2: {2, 2}, 3: {2, 3}, 4: {3, 4}, 5: {4, 5}, 6: {4, 6}, 7: {5, 6}, 10: {7, 9}, 20: {14, 17}} {
		w := &Swarm{Auto: &Auto{}}
		if got := [2]int{planNeed(n), w.endNeed(n)}; got != want {
			t.Errorf("%d members: %v, want %v", n, got, want)
		}
	}
	f := launched(t, 20, 6, 2000, nil)
	f.sw.Auto.Debate = 0 // no framing to go through
	for _, p := range f.sw.Auto.Peers {
		p.Turns = 1 // nor first turns
	}
	f.as(f.sids[0], "essaim_proposer", `{"texte":"plan","taches":[{"texte":"x"}]}`, 200, "14 of 20 needed")
	for i := 1; i < 14; i++ {
		f.as(f.sids[i], "essaim_voter", `{"proposition":1,"pour":true}`, 200)
	}
	if p := f.sw.Proposals[0]; p.Status != "adoptée" {
		t.Fatalf("%+v", p)
	}
	// 7 silent: 9 of 13.
	f.as(f.sids[1], "essaim_proposer", `{"texte":"plan 2","taches":[{"texte":"y"}]}`, 200)
	p := f.sw.Proposals[1]
	p.Proxies = map[string]*Proxy{} // the clerk found nothing in what they wrote
	for i := 13; i < 20; i++ {
		p.Proxies[f.key(i)] = &Proxy{Reason: outSilent, State: proxyNone}
	}
	for i := 10; i < 12; i++ {
		f.as(f.sids[i], "essaim_voter", `{"proposition":2,"pour":false,"texte":"non"}`, 200)
	}
	for i := 2; i < 9; i++ {
		f.as(f.sids[i], "essaim_voter", `{"proposition":2,"pour":true}`, 200)
	}
	f.as(f.sids[9], "essaim_voter", `{"proposition":2,"pour":true}`, 200, "9 for, 2 against, 7 silent, 9 of 13 needed", "answers the objections first")
	if f.sw.waiting(f.key(12)) != nil {
		t.Error("still called to vote when it is decided")
	}
	// The author is silent too: it closes after its turns.
	for i := 0; i < 10 && p.Status == ""; i++ {
		f.next(1)
	}
	if p.Status != "adoptée" || f.obj(1).State != stNoAnswer {
		t.Fatalf("%+v %+v", p, f.obj(1))
	}
	// Even 10 of 20 without an opinion do not hold the others.
	f.as(f.sids[2], "essaim_proposer", `{"texte":"plan 3","taches":[{"texte":"z"}]}`, 200)
	p = f.sw.Proposals[2]
	p.Proxies = map[string]*Proxy{}
	for i := 10; i < 20; i++ {
		p.Proxies[f.key(i)] = &Proxy{Reason: outSilent, State: proxyNone}
	}
	for i := range 7 {
		if i != 2 {
			f.as(f.sids[i], "essaim_voter", `{"proposition":3,"pour":true}`, 200)
		}
	}
	if p.Status != "adoptée" {
		t.Errorf("%+v", p)
	}
	// But nobody decides alone.
	f.as(f.sids[3], "essaim_proposer", `{"texte":"plan 4","taches":[{"texte":"z"}]}`, 200)
	p = f.sw.Proposals[3]
	p.Proxies = map[string]*Proxy{}
	for i := range 20 {
		if i != 3 {
			p.Proxies[f.key(i)] = &Proxy{Reason: outSilent, State: proxyNone}
		}
	}
	if re := f.ask(`{"libres":1}`); !re.Paused || p.Status != "" || !strings.Contains(f.sw.Auto.Why, "only one member") {
		t.Errorf("%+v %+v", re, p)
	}
}

// Rule 9: the loop of demo-village: the end is countered, a corrective plan,
// then the end; and loops that change nothing lower the bar of the end.
func TestLoops(t *testing.T) {
	f := launched(t, 5, 2, 400, nil)
	f.open()
	a := f.sw.Auto
	f.as(f.sids[1], "essaim_objecter", `{"texte":"non","piste":1,"critere":1}`, 200)
	f.as(f.sids[0], "essaim_repondre", `{"objection":1,"position":"refute","texte":"si"}`, 200)
	f.as(f.sids[1], "essaim_repondre", `{"objection":1,"position":"maintient","texte":"tant pis"}`, 200)
	f.as(f.sids[0], "essaim_proposer", `{"texte":"plan","piste":1,"taches":[{"texte":"plans.md"}]}`, 200)
	for i := 1; i < 4; i++ {
		f.as(f.sids[i], "essaim_voter", `{"proposition":1,"pour":true}`, 200)
	}
	if a.Loop != 2 || a.Barren != 0 {
		t.Fatalf("loop %d barren %d", a.Loop, a.Barren)
	}
	f.as(f.sids[2], "essaim_prendre", `{}`, 200)
	f.as(f.sids[2], "essaim_finir", `{"resultat":"plans.md"}`, 200)
	// Three members examine the result, rather those who did no task.
	re := f.next(2)
	re = append(re, f.next(2)...)
	if k := kinds(f, re); len(k) != 3 || k[0] != doReview || k[2] != doReview || slices.ContainsFunc(re, func(t Turn) bool { return t.SID == f.sids[2] }) {
		t.Fatalf("%v", k)
	}
	if re := f.next(2); len(re) != 1 || !strings.Contains(re[0].Prompt, "bilan") {
		t.Fatalf("after the review, the end or a corrective plan: %+v", re)
	}
	f.as(f.sids[0], "essaim_proposer", `{"texte":"fini","fin":true}`, 422, "bilan")
	f.as(f.sids[0], "essaim_proposer", `{"texte":"fini","fin":true,"bilan":[{"critere":1,"etat":"atteint","preuve":"plans.md"},{"critere":1,"etat":"atteint","preuve":"x"}]}`, 422, "once")
	f.as(f.sids[0], "essaim_proposer", `{"texte":"fini","fin":true,"bilan":[{"critere":1,"etat":"atteint","preuve":"plans.md"},{"critere":2,"etat":"bof","preuve":"x"},{"critere":3,"etat":"non","preuve":"x"}]}`, 422, "etat")
	f.as(f.sids[0], "essaim_proposer", `{"texte":"fini","fin":true,"bilan":[{"critere":1,"etat":"atteint","preuve":"plans.md"},{"critere":2,"etat":"partiel","preuve":""},{"critere":3,"etat":"non","preuve":"x"}]}`, 422, "proof")
	end := `{"texte":"fini","fin":true,"bilan":[{"critere":1,"etat":"atteint","preuve":"plans.md"},{"critere":2,"etat":"partiel","preuve":"devis"},{"critere":3,"etat":"non","preuve":"pas d'image"}]}`
	f.as(f.sids[0], "essaim_proposer", end, 200, "5 of 5")
	for i := 1; i < 4; i++ {
		f.as(f.sids[i], "essaim_voter", `{"proposition":2,"pour":true}`, 200)
	}
	f.as(f.sids[4], "essaim_voter", `{"proposition":2,"pour":false,"texte":"pas belle","critere":3}`, 200)
	f.as(f.sids[0], "essaim_repondre", `{"objection":2,"position":"concede","texte":"oui","change":"une perspective"}`, 200)
	if p := f.sw.Proposals[1]; p.Status != "" {
		t.Fatal("closed before the opponent could vote again")
	}
	f.as(f.sids[4], "essaim_repondre", `{"objection":2,"position":"maintient","texte":"il la faut d'abord"}`, 200)
	if p := f.sw.Proposals[1]; p.Status != "rejetée" || a.Loop != 3 || a.Barren != 0 {
		t.Fatalf("%+v loop %d barren %d", p, a.Loop, a.Barren)
	}
	if re := f.next(1); len(re) != 1 || !strings.Contains(re[0].Prompt, "une perspective") {
		t.Fatalf("the promise is lost: %+v", re)
	}
	f.as(f.sids[4], "essaim_proposer", `{"texte":"perspective","piste":1,"taches":[{"texte":"vue.png"}]}`, 200)
	for i := range 3 {
		f.as(f.sids[i], "essaim_voter", `{"proposition":3,"pour":true}`, 200)
	}
	f.as(f.sids[4], "essaim_prendre", `{}`, 200)
	f.as(f.sids[4], "essaim_finir", `{"resultat":"vue.png"}`, 200)
	f.as(f.sids[0], "essaim_proposer", strings.Replace(end, `"non","preuve":"pas d'image"`, `"atteint","preuve":"vue.png"`, 1), 200)
	for i := 1; i < 5; i++ {
		f.as(f.sids[i], "essaim_voter", `{"proposition":4,"pour":true}`, 200)
	}
	if f.sw.Closed.IsZero() {
		t.Fatal("not finished")
	}
	// Loops without any change.
	g := &Service{now: time.Now}
	w := &Swarm{Auto: &Auto{Loop: 1}}
	g.endLoop(w)
	g.endLoop(w)
	if w.Auto.Barren != maxBarren || w.endNeed(20) != 14 {
		t.Errorf("%+v %d", w.Auto, w.endNeed(20))
	}
}

// Rule 10: a swarm saved before these rules goes on as it was.
func TestOldBoard(t *testing.T) {
	f := launched(t, 3, 1, 100, nil)
	old := `{"works":{},"messages":[],"swarms":[{"name":"villa","goal":"b","lead":"","lead_name":"","members":{"helium/a":"Alba","helium/b":"Basile","helium/c":"Chloé"},
		"tasks":[{"id":1,"text":"plans"}],"created":"2026-12-01T10:00:00Z","proposals":[{"id":1,"by":"helium/a","by_name":"Alba","text":"p","votes":{},"status":"adoptée","created":"2026-12-01T10:00:00Z"}],
		"auto":{"machine":"helium","model":"haiku","rights":"fichiers","at_once":1,"turns":9,"max":100,"planned":true,"peers":[
		{"key":"helium/a","sid":"a","name":"Alba","angle":"x","turns":3},{"key":"helium/b","sid":"b","name":"Basile","angle":"y","turns":3},{"key":"helium/c","sid":"c","name":"Chloé","angle":"z","turns":3}]}}]}`
	if err := os.WriteFile(f.s.Path, []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	f.s.st = New(f.view, nil, f.s.Path).st
	sw := f.s.st.Swarms[0]
	re := f.ask(`{"libres":1}`)
	if len(re.Turns) != 1 || !strings.Contains(re.Turns[0].Prompt, "are free") || sw.sealed() || sw.Auto.framing() {
		t.Fatalf("%+v", re.Turns)
	}
	for _, want := range []string{"Speak and write in the language of the user's goal.", "never the person"} {
		if !strings.Contains(re.Turns[0].Rules, want) {
			t.Error("rules without", want)
		}
	}
	f.as("b", "essaim_objecter", `{"texte":"non","envers":"Alba"}`, 200) // the register works there too
	f.as("b", "essaim_prendre", `{}`, 200, "plans")
}

func TestSwarmSixtySeats(t *testing.T) {
	for _, keys := range [][]string{nil, {"helium/sid-ada"}} {
		f := launched(t, 60, 6, 240, map[string]any{"keys": keys})
		if len(f.sw.Members) != 60 || len(f.sw.Auto.Peers) != 60 || f.sw.Auto.AtOnce != 6 {
			t.Fatalf("got %d members, %d peers and %d simultaneous turns", len(f.sw.Members), len(f.sw.Auto.Peers), f.sw.Auto.AtOnce)
		}
		if len(keys) > 0 && (!f.peer(0).Deployed || f.peer(0).Key != keys[0]) {
			t.Fatal("deployed session lost")
		}
	}
}

// Without a limit, all the members have their turn at the same time.
func TestEveryoneAtOnce(t *testing.T) {
	f := launched(t, 20, 0, 400, nil)
	ask := func(running []string, want int) EngineReply {
		t.Helper()
		b, _ := json.Marshal(EngineAsk{Free: 60, Running: running})
		re := f.ask(string(b))
		if len(re.Turns) != want {
			t.Fatalf("%d turns, want %d", len(re.Turns), want)
		}
		return re
	}
	ask(nil, 1) // the frame
	f.as(f.sids[0], "essaim_cadrer", `{"compris":"villa","criteres":["cool","cheap","solid"]}`, 200)
	if re := ask(nil, 20); re.AtOnce != 20 { // the tracks
		t.Error(re.AtOnce)
	}
	ask(f.sids[:12], 8)
	for _, sid := range f.sids {
		f.as(sid, "essaim_piste", `{"titre":"t","texte":"x"}`, 200)
	}
	ask(nil, 20)        // the debate
	for i := range 10 { // ten are attacked: all answer together
		f.as(f.sids[10+i], "essaim_objecter", fmt.Sprintf(`{"texte":"no","piste":%d,"critere":1}`, i+1), 200)
	}
	for _, k := range kinds(f, ask(nil, 10).Turns) {
		if k != doReply {
			t.Error(k)
		}
	}
}
