package office

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

// voting is a swarm with a first plan (task 1) adopted and, if again, a second
// one at the vote, proposed by the first member.
func voting(t *testing.T, n int, extra map[string]any) *fixture {
	f := launched(t, n, 0, 400, extra)
	f.open()
	f.as(f.sids[1], "essaim_objecter", `{"texte":"non","piste":1,"critere":1}`, 200)
	f.as(f.sids[0], "essaim_repondre", `{"objection":1,"position":"refute","texte":"si"}`, 200)
	f.as(f.sids[1], "essaim_repondre", `{"objection":1,"position":"maintient","texte":"tant pis"}`, 200)
	return f
}

func (f *fixture) propose(i int, text string) *Proposal {
	f.Helper()
	f.as(f.sids[i], "essaim_proposer", fmt.Sprintf(`{"texte":%q,"piste":1,"taches":[{"texte":"x"}]}`, text), 200)
	return f.sw.Proposals[len(f.sw.Proposals)-1]
}

func (f *fixture) yes(p *Proposal, who ...int) {
	f.Helper()
	for _, i := range who {
		f.as(f.sids[i], "essaim_voter", fmt.Sprintf(`{"proposition":%d,"pour":true}`, p.ID), 200)
	}
}

func (f *fixture) later(d time.Duration) {
	at := f.s.now().Add(d)
	f.s.now = func() time.Time { return at }
}

func (f *fixture) engine(q EngineAsk) EngineReply {
	b, _ := json.Marshal(q)
	return f.ask(string(b))
}

func clerkOf(l []Turn) *Turn {
	if i := slices.IndexFunc(l, func(t Turn) bool { return t.Clerk }); i >= 0 {
		return &l[i]
	}
	return nil
}

func answer(l ...clerkVote) string {
	b, _ := json.Marshal(map[string]any{"votes": l})
	return string(b)
}

func mixedSwarm(t *testing.T, n int) *fixture {
	f := voting(t, n, nil)
	for _, p := range f.sw.Auto.Peers[:2] {
		p.Provider, p.Model = "codex", "gpt-x"
	}
	return f
}

// Three members of five are at their limit: the vote goes on, and what they
// think still counts.
func TestLimitDoesNotBlockTheVote(t *testing.T) {
	f := mixedSwarm(t, 5)
	p := f.propose(0, "plan")
	rest := []string{"claude"}
	f.yes(p, 1)
	re := f.engine(EngineAsk{Free: 1, Rest: rest})
	c := clerkOf(re.Turns)
	if c == nil || c.Provider != "codex" || c.Schema == "" {
		t.Fatalf("no clerk on what has usage left: %+v", re.Turns)
	}
	for i := 2; i < 5; i++ {
		if !strings.Contains(c.Prompt, fmt.Sprintf("texte de la piste %d", i+1)) {
			t.Error("the record of", i, "is missing")
		}
	}
	if strings.Contains(c.Prompt, "2 for") || p.Status != "" {
		t.Error("the clerk knows how the others voted, or it is settled already")
	}
	// While it works: not killed, no second one, nobody nudged.
	run := []string{c.SID}
	if re := f.engine(EngineAsk{Free: 1, Rest: rest, Running: run}); len(re.Drop) > 0 || clerkOf(re.Turns) != nil || slices.Contains(kinds(f, re.Turns), doNudge) {
		t.Fatalf("%+v", re)
	}
	name := func(i int) string { return f.peer(i).Name }
	f.engine(EngineAsk{Free: 1, Rest: rest, Ended: []Ended{{SID: c.SID, Cost: 0.1, Result: "Here:\n```json\n" + answer(
		clerkVote{Name: name(2), Position: "pour", Quote: "Texte de la « piste 3 »", Why: "its idea is in"},
		clerkVote{Name: name(3), Position: "contre", Quote: "texte de la piste 4", Why: "too dear", Criterion: 2},
		clerkVote{Name: name(4), Position: "abstention", Why: "nothing"}) + "\n```"}}})
	if v := p.Votes[f.key(2)]; !v.Yes || v.Proxy != outLimit {
		t.Errorf("%+v", v)
	}
	o := f.obj(2)
	if v := p.Votes[f.key(3)]; v.Yes || o == nil || o.By != f.key(3) || o.Criterion != 2 {
		t.Errorf("the opinion of an absent opponent is lost: %+v %+v", v, o)
	}
	if f.sw.silent(p) != 1 {
		t.Error("silent", f.sw.silent(p))
	}
	// 3 for, 1 against, of 4: adopted once the author has answered.
	f.as(f.sids[0], "essaim_repondre", `{"objection":2,"position":"concede","texte":"oui","change":"moins cher"}`, 200)
	f.engine(EngineAsk{Rest: rest})
	if p.Status != "adoptée" {
		t.Fatalf("%s", p.describe(f.sw))
	}
	// Back: they learn what was voted for them, once.
	seen := 0
	for range 4 {
		for _, x := range f.engine(EngineAsk{Free: 5}).Turns {
			if x.SID == f.sids[3] && strings.Contains(x.Prompt, "voted AGAINST for you") {
				seen++
			}
		}
	}
	if seen != 1 {
		t.Error("told", seen, "times")
	}
	found := false
	for _, e := range f.s.history(f.sw) {
		found = found || e.Kind == evVote && e.Who == name(3) && e.Proxy == outLimit
	}
	if !found {
		t.Error("the live page does not know")
	}
}

// A member in a long task is told of the vote at its next tool, then
// represented; it goes on working, and may still vote itself.
func TestLongTaskDoesNotBlockTheVote(t *testing.T) {
	f := voting(t, 4, nil)
	f.yes(f.propose(0, "plan"), 1, 2)
	f.as(f.sids[3], "essaim_prendre", `{}`, 200)
	busy := f.peer(3)
	f.engine(EngineAsk{Free: 4})
	run := []string{f.sids[3]}
	busy.Doing, busy.Began = doTask, f.s.now()
	f.later(10 * time.Minute)
	p := f.propose(0, "plan 2")
	f.yes(p, 1)
	f.as(f.sids[2], "essaim_voter", `{"proposition":2,"pour":false,"texte":"trop cher","critere":2}`, 200)
	f.as(f.sids[0], "essaim_repondre", `{"objection":2,"position":"refute","texte":"non"}`, 200)
	f.as(f.sids[2], "essaim_repondre", `{"objection":2,"position":"maintient","texte":"si"}`, 200)
	// 2 for, 1 against, 3 of 4 needed: it hangs on the busy one.
	if re := f.engine(EngineAsk{Running: run, Free: 1}); clerkOf(re.Turns) != nil || p.Status != "" {
		t.Fatal("no time to vote by itself")
	}
	remind := func() string {
		_, s := f.post("/office/rappel", map[string]any{"machine": "helium", "sid": f.sids[3]})
		return s
	}
	if s := remind(); !strings.Contains(s, "A vote is open") {
		t.Error("not told:", s)
	}
	if s := remind(); strings.Contains(s, "vote") {
		t.Error("told twice")
	}
	f.later(busyGrace + time.Second)
	c := clerkOf(f.engine(EngineAsk{Running: run, Free: 1}).Turns)
	if c == nil {
		t.Fatal("the vote waits for the long task")
	}
	// Words that are not its own are refused, three times: then its track decides.
	bad := answer(clerkVote{Name: busy.Name, Position: "contre", Quote: "je n'ai jamais écrit cela", Criterion: 1})
	c = clerkOf(f.engine(EngineAsk{Running: run, Free: 1, Ended: []Ended{{SID: c.SID, Result: bad}}}).Turns)
	if c == nil || len(p.Votes) != 3 {
		t.Fatalf("an invented quote went through, or no second try: %+v", p.Votes)
	}
	if !strings.Contains(c.Prompt, "The last answer was refused") {
		t.Error("the next one does not know why")
	}
	c = clerkOf(f.engine(EngineAsk{Running: run, Free: 1, Ended: []Ended{{SID: c.SID, Result: bad}}}).Turns)
	busy.Backs = 1
	f.engine(EngineAsk{Running: run, Ended: []Ended{{SID: c.SID, Error: "crash"}}})
	if v := p.Votes[f.key(3)]; !v.Yes || v.Proxy != outBusy || p.Status != "adoptée" {
		t.Fatalf("%+v %s", v, p.describe(f.sw))
	}
	if f.sw.Tasks[0].By != f.key(3) || !busy.Running {
		t.Error("its task was taken from it")
	}
}

// The vote of the member itself replaces that of the clerk.
func TestOwnVoteReplacesTheClerk(t *testing.T) {
	f := mixedSwarm(t, 6)
	p := f.propose(0, "plan")
	c := clerkOf(f.engine(EngineAsk{Free: 1, Rest: []string{"claude"}}).Turns)
	f.engine(EngineAsk{Rest: []string{"claude"}, Ended: []Ended{{SID: c.SID, Result: answer(
		clerkVote{Name: f.peer(2).Name, Position: "contre", Quote: "texte de la piste 3", Why: "no", Criterion: 1})}}})
	if v := p.Votes[f.key(2)]; v.Proxy == "" || p.Status != "" {
		t.Fatalf("%+v %s", v, p.Status)
	}
	if len(f.sw.waiting(f.key(2))) != 1 {
		t.Error("it is not called to vote itself")
	}
	f.yes(p, 2) // no reason asked: it had said nothing itself
	if v := p.Votes[f.key(2)]; !v.Yes || v.Proxy != "" || f.obj(2).State != stWithdrawn {
		t.Errorf("%+v %+v", v, f.obj(2))
	}
}

// A clerk that is lost is replaced, one at its own limit is not blamed, and a
// swarm where every seat is taken by a long task still has one.
func TestClerkLost(t *testing.T) {
	f := mixedSwarm(t, 5)
	p := f.propose(0, "plan")
	rest := []string{"claude"}
	first := clerkOf(f.engine(EngineAsk{Free: 1, Rest: rest}).Turns)
	second := clerkOf(f.engine(EngineAsk{Free: 1, Rest: rest}).Turns) // the engine never got it
	if second == nil || second.SID == first.SID {
		t.Fatal("not replaced")
	}
	f.engine(EngineAsk{Rest: rest, Ended: []Ended{{SID: second.SID, Error: "limit", Limit: true}}})
	if x := p.Proxies[f.key(2)]; x.Tries != 1 || x.State != "" {
		t.Errorf("%+v", x)
	}
	g := voting(t, 4, nil)
	g.sw.Auto.AtOnce = 1
	q := g.propose(0, "plan")
	g.peer(3).Doing = doTask
	g.later(busyGrace + time.Second)
	if clerkOf(g.engine(EngineAsk{Free: 1, Running: []string{g.sids[3]}}).Turns) == nil {
		t.Error("the only seat is held by a long task, and nobody votes", q.describe(g.sw))
	}
	if n := len(g.engine(EngineAsk{Free: 1, Running: []string{g.sids[3], q.Clerk.SID}}).Turns); n != 0 {
		t.Error("more than one over the seats", n)
	}
}

// A session of the user that is a member, at its limit or busy elsewhere,
// does not pause the swarm any more.
func TestDeployedAway(t *testing.T) {
	f := launched(t, 3, 0, 100, map[string]any{"keys": []string{"helium/sid-ada"}})
	a := f.sw.Auto
	for _, c := range []struct {
		state   claudestate.State
		limited bool
		want    string
	}{{claudestate.Idle, true, outLimit}, {claudestate.Working, false, outBusy}, {claudestate.Idle, false, ""}} {
		f.list[0].State, f.list[0].Limited = c.state, c.limited
		f.engine(EngineAsk{})
		if a.Paused || a.Peers[0].Away != c.want {
			t.Errorf("%+v: paused %v (%s), away %q", c, a.Paused, a.Why, a.Peers[0].Away)
		}
	}
}

func TestQuoted(t *testing.T) {
	for q, want := range map[string]bool{"Pas de clim BRUYANTE": true, "«pas de clim, bruyante»": true, "clim": false, "une clim silencieuse": false, "": false} {
		if quoted("- said: je ne veux pas de clim bruyante ici", q) != want {
			t.Error(q)
		}
	}
}
