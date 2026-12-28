package office

// A simulation of a swarm without Claude: scripted members, drawn at random,
// play whole swarms through the real engine and the real tools, over HTTP.
// It measures the engine (who gets the floor, when, at what cost in turns),
// NOT the quality of the arguments. The results are in MESURES.md.
//
// The same file runs on the engine from before the debate rules (03b0a26):
// it uses no field or function that engine does not have, and finds out from
// the board which rules apply. To measure:
//
//	SIM_RUNS=30 go test -count=1 -run TestDebateSimulation -v ./internal/office

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

// simHabits are the habits of the members, the same for both engines.
// They are assumptions, not observations.
type simHabits struct {
	name    string
	members int     // 20 if 0
	against float64 // chance to vote against; halved after each rejection
	mute    float64 // chance that a turn produces nothing
	defect  float64 // chance that an examination finds a defect; halved after each plan
	promise float64 // chance that a promised change alone brings a corrective plan
	object  float64 // chance to object in a debate turn
	chat    float64 // chance to also write to the swarm in a turn given to reply or to move things on
}

const (
	simPropose = 0.3 // chance to propose when a debate turn invites to
	simAnswer  = 0.9 // chance to answer an objection one has just been shown
	simRevote  = 0.5 // chance that an answered opponent votes for
)

type simBoard struct {
	Closed time.Time `json:"closed"`
	Tasks  []struct {
		ID   int       `json:"id"`
		By   string    `json:"by"`
		Done time.Time `json:"done"`
	} `json:"tasks"`
	Proposals []struct {
		ID     int             `json:"id"`
		By     string          `json:"by"`
		End    bool            `json:"end"`
		Status string          `json:"status"`
		Votes  map[string]Vote `json:"votes"`
	} `json:"proposals"`
	Auto struct {
		Why     string `json:"why"`
		Planned bool   `json:"planned"`
		Debate  int    `json:"debate"`
		Peers   []struct {
			Key, SID, Name string
		} `json:"peers"`
		Criteria []string `json:"criteria"`
		Tracks   []struct {
			ID int    `json:"id"`
			By string `json:"by"`
		} `json:"tracks"`
		Objections []struct {
			ID       int    `json:"id"`
			Kind     string `json:"kind"`
			By       string `json:"by"`
			To       string `json:"to"`
			Proposal int    `json:"proposal"`
			State    string `json:"state"`
			Turn     string `json:"turn"`
			Replies  []struct {
				By string `json:"by"`
			} `json:"replies"`
		} `json:"objections"`
	} `json:"auto"`
}

// simObj is what the simulation itself notes of an objection.
type simObj struct {
	by, to  int
	turn    int
	at      time.Time
	answers int // of the target
	delayT  int
	delay   time.Duration
}

type simTurn struct {
	who    int
	prompt string
	kind   string
	end    time.Time
	answer []int // objections it was shown and may answer
	task   int
}

type simResult struct {
	raised, answered, exchanges int
	delayT, delayMin            []float64
	votesAgainst, votesAnswered int
	loops, adopted, rejected    int
	turns                       int
	kinds                       map[string]int
	acts, talks                 []int // by member
	ended                       string
	refused                     map[string]int
	firstPlan                   int // turns before the first plan adopted
}

type sim struct {
	*world
	h     simHabits
	r     *rand.Rand
	res   simResult
	objs  map[int]*simObj
	b     simBoard
	rejs  int
	plans int
}

var simDigits = regexp.MustCompile(`\d+`)

var simTag = regexp.MustCompile(`#([OR])(\d+)>(\d+)#`)

func (m *sim) board() *simBoard {
	raw, err := json.Marshal(m.s.st.Swarms[0])
	if err != nil {
		m.Fatal(err)
	}
	m.b = simBoard{}
	if err := json.Unmarshal(raw, &m.b); err != nil {
		m.Fatal(err)
	}
	return &m.b
}

func (m *sim) tool(who int, op string, v map[string]any) (bool, string) {
	v["machine"], v["sid"] = "helium", m.b.Auto.Peers[who].SID
	c, text := m.post("/office/op/"+op, v)
	if c != 200 {
		m.res.refused[op+": "+simDigits.ReplaceAllString(short(text, 50), "N")]++
	}
	return c == 200, text
}

func (m *sim) chance(p float64) bool { return m.r.Float64() < p }

func (m *sim) say(who int, tone, text string) {
	if ok, _ := m.tool(who, "dire", map[string]any{"a": "essaim:villa", "texte": text, "ton": tone}); ok {
		m.res.acts[who]++
	}
}

func (m *sim) secs(a, b int) time.Duration {
	return time.Duration(a+m.r.Intn(b-a+1)) * time.Second
}

func simKind(prompt string) string {
	for _, k := range [][2]string{
		{"You frame the goal", "debat"}, {"The tracks are sealed", "debat"}, {"You have the floor", "replique"},
		{"First turn", "debat"}, {"Proposal(s) to vote on", "vote"}, {"You have task", "travail"},
		{"Some tasks are free", "travail"}, {"The plan is carried out", "travail"}, {"Somebody wrote", "debat"},
		{"The debate is moving on", "debat"}, {"The tracks are open", "debat"},
	} {
		if strings.Contains(prompt, k[0]) {
			return k[1]
		}
	}
	return "relance"
}

// begin: the member reads, and learns what it may answer.
func (m *sim) begin(t *Turn, who int) *simTurn {
	b := m.board()
	x := &simTurn{who: who, prompt: t.Prompt, kind: simKind(t.Prompt)}
	key := b.Auto.Peers[who].Key
	_, text := m.tool(who, "lire", map[string]any{})
	if b.Auto.Debate == 0 { // only what it has just read
		for _, g := range simTag.FindAllStringSubmatch(text, -1) {
			if g[3] == strconv.Itoa(who) {
				id, _ := strconv.Atoi(g[2])
				x.answer = append(x.answer, id)
			}
		}
	} else {
		for _, o := range b.Auto.Objections {
			if o.Turn == key {
				x.answer = append(x.answer, o.ID)
				if o.Kind == "vote" && x.kind == "replique" {
					x.kind = "vote"
				}
			}
		}
	}
	dur := m.secs(40, 120)
	if x.kind == "travail" && !strings.Contains(x.prompt, "The plan is carried out") {
		dur = m.secs(300, 720)
		for _, task := range b.Tasks {
			if task.By == key && task.Done.IsZero() {
				x.task = task.ID
			}
		}
		if x.task == 0 {
			if ok, _ := m.tool(who, "essaim_prendre", map[string]any{}); ok {
				for _, task := range m.board().Tasks {
					if task.By == key && task.Done.IsZero() {
						x.task = task.ID
					}
				}
			}
		}
	}
	x.end = m.now.Add(dur)
	m.res.turns++
	m.res.kinds[strings.Replace(x.kind, "replique", "debat", 1)]++
	if x.kind == "debat" || x.kind == "replique" {
		m.res.talks[who]++
	}
	return x
}

func (m *sim) other(who int) int {
	o := m.r.Intn(len(m.b.Auto.Peers) - 1)
	if o >= who {
		o++
	}
	return o
}

// object attacks somebody: a track, a finished task (task > 0) or, with the
// old engine, a message with the tone of an objection and its target.
func (m *sim) object(who, task int) bool {
	to := m.other(who)
	var ok bool
	id := len(m.objs) + 1
	if m.b.Auto.Debate == 0 {
		ok, _ = m.tool(who, "dire", map[string]any{"a": "essaim:villa", "ton": "objection", "envers": m.b.Auto.Peers[to].Name,
			"texte": fmt.Sprintf("#O%d>%d# ton choix ne tient pas", id, to)})
	} else {
		v := map[string]any{"critere": 1, "texte": "ton choix ne tient pas"}
		target := ""
		switch {
		case task > 0:
			v["tache"] = task
			for _, t := range m.b.Tasks {
				if t.ID == task {
					target = t.By
				}
			}
		default:
			for _, t := range m.b.Auto.Tracks {
				if t.By == m.b.Auto.Peers[to].Key {
					v["piste"], target = t.ID, t.By
				}
			}
			if target == "" {
				v["envers"], target = m.b.Auto.Peers[to].Name, m.b.Auto.Peers[to].Key
			}
		}
		var text string
		ok, text = m.tool(who, "essaim_objecter", v)
		if ok {
			fmt.Sscanf(text, "Objection %d", &id)
			for i, p := range m.b.Auto.Peers {
				if p.Key == target {
					to = i
				}
			}
		}
	}
	if ok {
		m.res.acts[who]++
		m.res.raised++
		m.objs[id] = &simObj{by: who, to: to, turn: m.res.turns, at: m.now}
	}
	return ok
}

// answer: the target or the attacker, with the same habits in both engines.
func (m *sim) answer(who, id int) {
	fresh := m.b.Auto.Debate > 0
	o := m.objs[id]
	pick := func(p ...any) string { // "a", 0.5, "b", 0.3...: the last one takes the rest
		x := m.r.Float64()
		for i := 0; i+1 < len(p); i += 2 {
			if x -= p[i+1].(float64); x < 0 {
				return p[i].(string)
			}
		}
		return p[len(p)-1].(string)
	}
	target := o != nil && o.to == who
	vote := 0
	if fresh {
		for _, e := range m.board().Auto.Objections {
			if e.ID == id && e.Kind == "vote" {
				vote, target = e.Proposal, e.To == m.b.Auto.Peers[who].Key
			}
		}
	}
	pos := ""
	if target {
		pos = pick("refute", 0.55, "contre", 0.2, "concede")
	} else if vote > 0 {
		if m.chance(simRevote) {
			if ok, _ := m.tool(who, "essaim_voter", map[string]any{"proposition": vote, "pour": true, "texte": "convaincu"}); ok {
				m.res.acts[who]++
			}
			return
		}
		pos = "maintient"
	} else {
		pos = pick("maintient", 0.4, "accepte", 0.3, "replique", 0.2, "esquive")
	}
	ok := false
	if fresh {
		ok, _ = m.tool(who, "essaim_repondre", map[string]any{"objection": id, "position": pos, "texte": "voici pourquoi", "change": "je change ceci"})
	} else {
		// The exchange goes on only if this calls for an answer, and
		// stops after three answers, like the new rules.
		next, tag := o.by, ""
		if !target {
			next = o.to
		}
		if target && pos != "concede" && o.answers < 2 || pos == "replique" || pos == "esquive" {
			tag = fmt.Sprintf("#R%d>%d# ", id, next)
		}
		ok, _ = m.tool(who, "dire", map[string]any{"a": "essaim:villa", "ton": "info", "envers": m.b.Auto.Peers[next].Name, "texte": tag + pos})
	}
	if !ok {
		return
	}
	m.res.acts[who]++
	if o != nil && target {
		if o.answers == 0 {
			o.delayT, o.delay = m.res.turns-o.turn, m.now.Sub(o.at)
		}
		o.answers++
	}
}

func (m *sim) propose(who int, end bool) {
	b := m.board()
	for _, p := range b.Proposals {
		if p.Status == "" {
			return
		}
	}
	v := map[string]any{"texte": "ma proposition"}
	if end {
		v["fin"] = true
		rep := []map[string]any{}
		for i := range b.Auto.Criteria {
			rep = append(rep, map[string]any{"critere": i + 1, "etat": "atteint", "preuve": "fichier.md"})
		}
		v["bilan"] = rep
	} else {
		n := 6
		if b.Auto.Planned {
			n = 2
		}
		tasks := []map[string]any{}
		for i := range n {
			tasks = append(tasks, map[string]any{"texte": fmt.Sprintf("fichier %d", i+1)})
		}
		tasks[n-1]["apres"] = []int{1}
		v["taches"] = tasks
		if len(b.Auto.Tracks) > 0 {
			v["piste"] = b.Auto.Tracks[m.r.Intn(len(b.Auto.Tracks))].ID
		}
	}
	if ok, _ := m.tool(who, "essaim_proposer", v); ok {
		m.res.acts[who]++
	}
}

// finish: what the member did in its turn.
func (m *sim) finish(x *simTurn) {
	who, h := x.who, m.h
	if m.chance(h.mute) {
		return
	}
	b := m.board()
	key := b.Auto.Peers[who].Key
	for _, id := range x.answer {
		if m.chance(simAnswer) {
			m.answer(who, id)
		}
	}
	if (x.kind == "replique" || x.kind == "relance") && m.chance(h.chat) {
		m.say(who, "idee", "au passage")
	}
	b = m.board()
	// It votes whenever it can: every prompt asks for it.
	for _, p := range b.Proposals {
		if _, voted := p.Votes[key]; p.Status != "" || voted || !strings.Contains(strings.ToLower(x.prompt), "vote") {
			continue
		}
		pour := !m.chance(h.against / float64(int(1)<<min(m.rejs, 10)))
		m.tool(who, "essaim_voter", map[string]any{"proposition": p.ID, "pour": pour, "texte": "ma raison", "critere": 1})
		if !pour {
			m.res.votesAgainst++
		}
	}
	has := func(s string) bool { return strings.Contains(x.prompt, s) }
	b = m.board()
	lastRejected := len(b.Proposals) > 0 && b.Proposals[len(b.Proposals)-1].Status == "rejetée"
	defect := h.defect / float64(int(1)<<min(max(m.plans-1, 0), 10))
	switch {
	case has("You frame the goal"):
		m.tool(who, "essaim_cadrer", map[string]any{"compris": "une villa fraîche", "criteres": []string{"fraîche", "sobre", "belle"}})
	case has("The tracks are sealed"):
		if ok, _ := m.tool(who, "essaim_piste", map[string]any{"titre": "ma piste", "texte": "voici comment"}); ok {
			m.res.acts[who]++
		}
	case x.task > 0:
		if m.chance(0.8) { // otherwise it goes on in its next turn
			m.tool(who, "essaim_finir", map[string]any{"tache": x.task, "resultat": "fichier.md"})
		}
	case has("The plan is carried out"):
		if m.chance(defect) {
			for _, t := range b.Tasks {
				if !t.Done.IsZero() && t.By != key {
					if !m.object(who, t.ID) {
						m.res.refused["(defects found by an examination and lost)"]++
					}
					return
				}
			}
		}
	case x.kind == "debat":
		if !(m.chance(h.object) && m.object(who, 0)) {
			m.say(who, "idee", "mon idée")
		}
		if !b.Auto.Planned && has("propose a plan") && m.chance(simPropose) {
			m.propose(who, false)
		}
	case x.kind == "relance":
		switch {
		case has("still needs"):
			m.object(who, 0)
		case !b.Auto.Planned:
			m.propose(who, false)
		case has("propose the end now"):
			m.propose(who, true)
		case has("- defect left") || lastRejected || m.chance(defect) || has("- promised in") && m.chance(h.promise):
			m.propose(who, false)
		default:
			m.propose(who, true)
		}
	}
}

func simulate(t *testing.T, h simHabits, members, atOnce, turns int, seed int64) *simResult {
	w := newWorld(t)
	w.s.Path = "" // in memory, faster
	view := w.s.View
	w.s.View = func() mesh.View { v := view(); v.Machines[0].Self = true; return v }
	w.s.Launch = func(string) error { return nil }
	if c, s := w.post("/office/essaims", map[string]any{"but": "une villa climatisée", "essaim": "villa", "nombre": members, "modele": "haiku", "droits": "fichiers", "tours": turns, "ensemble": atOnce}); c != 204 {
		t.Fatal(c, s)
	}
	m := &sim{world: w, h: h, r: rand.New(rand.NewSource(seed)), objs: map[int]*simObj{}}
	m.res = simResult{kinds: map[string]int{}, refused: map[string]int{}, acts: make([]int, members), talks: make([]int, members)}
	who := map[string]int{}
	for i, p := range m.board().Auto.Peers {
		who[p.SID] = i
	}
	var run []*simTurn
	ended := []map[string]any{}
	for quiet := 0; ; {
		sids := []string{}
		for _, x := range run {
			sids = append(sids, m.b.Auto.Peers[x.who].SID)
		}
		q, _ := json.Marshal(map[string]any{"libres": 1, "en_cours": sids, "finis": ended}) // one at a time, like moteur.go
		ended = ended[:0]
		req := httptest.NewRequest("POST", "/office/moteur/villa", strings.NewReader(string(q)))
		req.Header.Set(talk.Header, token)
		rec := httptest.NewRecorder()
		w.mux.ServeHTTP(rec, req)
		var re EngineReply
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &re) != nil {
			t.Fatal(rec.Code, rec.Body.String())
		}
		m.count()
		judge := len(re.Turns) == 1 && re.Turns[0].Name == "the judge" // the end was adopted
		if re.Closed || judge || re.Paused && len(run) == 0 {
			m.res.ended = "end adopted"
			if !re.Closed && !judge {
				m.res.ended = "paused: " + m.b.Auto.Why
			}
			break
		}
		if len(re.Turns) > 0 {
			quiet = 0
			for i := range re.Turns {
				run = append(run, m.begin(&re.Turns[i], who[re.Turns[i].SID]))
			}
			continue
		}
		if len(run) == 0 {
			if quiet++; quiet > 200 {
				m.res.ended = "BLOCKED: nobody has a turn"
				break
			}
			m.now = m.now.Add(3 * time.Second)
			continue
		}
		i := 0
		for j := range run {
			if run[j].end.Before(run[i].end) {
				i = j
			}
		}
		x := run[i]
		run = slices.Delete(run, i, i+1)
		m.now = x.end
		m.finish(x)
		ended = append(ended, map[string]any{"sid": m.b.Auto.Peers[x.who].SID, "cout": 0.3})
	}
	for _, o := range m.objs {
		if o.answers > 0 {
			m.res.answered++
			m.res.exchanges += o.answers
			m.res.delayT = append(m.res.delayT, float64(o.delayT))
			m.res.delayMin = append(m.res.delayMin, o.delay.Minutes())
		}
	}
	for _, o := range m.b.Auto.Objections {
		if o.Kind == "vote" && slices.ContainsFunc(o.Replies, func(r struct {
			By string `json:"by"`
		}) bool {
			return r.By == o.To
		}) {
			m.res.votesAnswered++
		}
	}
	return &m.res
}

// count keeps the outcome of the votes up to date.
func (m *sim) count() {
	b := m.board()
	m.res.adopted, m.res.rejected, m.rejs, m.plans = 0, 0, 0, 0
	for _, p := range b.Proposals {
		switch p.Status {
		case "adoptée":
			m.res.adopted++
			m.rejs = 0
			if !p.End {
				m.plans++
				if m.res.firstPlan == 0 {
					m.res.firstPlan = m.res.turns
				}
			}
		case "rejetée":
			m.res.rejected++
			m.rejs++
		}
	}
	m.res.loops = m.res.adopted + m.res.rejected
}

func simQuantile(v []float64, q float64) float64 {
	if len(v) == 0 {
		return -1
	}
	v = slices.Clone(v)
	slices.Sort(v)
	return v[int(q*float64(len(v)-1)+0.5)]
}

func TestDebateSimulation(t *testing.T) {
	runs := 1
	if n, _ := strconv.Atoi(os.Getenv("SIM_RUNS")); n > 0 {
		runs = n
	}
	base := simHabits{mute: 0.02, defect: 0.4, promise: 0.5, object: 0.6, chat: 0.3}
	vary := func(name string, f func(*simHabits)) simHabits {
		h := base
		h.name, h.against = name, 0.1
		f(&h)
		return h
	}
	cases := []simHabits{
		vary("5 % against", func(h *simHabits) { h.against = 0.05 }),
		vary("10 % against", func(h *simHabits) {}),
		vary("20 % against", func(h *simHabits) { h.against = 0.2 }),
		vary("10 %, replies only: no message beside", func(h *simHabits) { h.chat = 0 }),
		vary("10 %, no plan for a mere promise", func(h *simHabits) { h.promise = 0 }),
		vary("10 %, a plan for each promise", func(h *simHabits) { h.promise = 1 }),
		vary("10 %, 15 % silent turns", func(h *simHabits) { h.mute = 0.15 }),
		vary("10 %, few objections (20 %)", func(h *simHabits) { h.object = 0.2 }),
	}
	cases = append(cases, vary("10 %, 5 members, 2 at once, 60 turns", func(h *simHabits) { h.members = 5 }))
	if runs == 1 {
		cases = cases[1:2]
	}
	for _, h := range cases {
		t.Run(h.name, func(t *testing.T) {
			if simRules(t) == 0 && (h.promise != base.promise || h.chat != base.chat) {
				t.Skip("changes nothing before the debate rules")
			}
			members, atOnce, turnsMax := 20, 6, 300
			if h.members == 5 {
				members, atOnce, turnsMax = 5, 2, 60
			}
			var share, loops, per100, adopted, turns, delayT, delayMin, p90, cost, gapA, gapT, first, exch []float64
			sum := simResult{kinds: map[string]int{}, refused: map[string]int{}}
			ends := map[string]int{}
			for seed := range runs {
				r := simulate(t, h, members, atOnce, turnsMax, int64(seed+1))
				if strings.HasPrefix(r.ended, "BLOCKED") || r.turns > turnsMax {
					t.Errorf("seed %d: %s after %d turns", seed+1, r.ended, r.turns)
				}
				ends[r.ended]++
				sum.raised += r.raised
				sum.answered += r.answered
				sum.votesAgainst += r.votesAgainst
				sum.votesAnswered += r.votesAnswered
				for k, n := range r.kinds {
					sum.kinds[k] += n
				}
				for k, n := range r.refused {
					sum.refused[k] += n
				}
				if r.raised > 0 {
					share = append(share, 100*float64(r.answered)/float64(r.raised))
				}
				if r.answered > 0 {
					cost = append(cost, float64(r.kinds["debat"])/float64(r.answered))
					exch = append(exch, float64(r.exchanges)/float64(r.answered))
				}
				delayT, delayMin = append(delayT, r.delayT...), append(delayMin, r.delayMin...)
				p90 = delayMin
				loops, adopted, turns = append(loops, float64(r.loops)), append(adopted, float64(r.adopted)), append(turns, float64(r.turns))
				per100 = append(per100, 100*float64(r.loops)/float64(r.turns))
				gapA = append(gapA, float64(slices.Max(r.acts)-slices.Min(r.acts)))
				gapT = append(gapT, float64(slices.Max(r.talks)-slices.Min(r.talks)))
				first = append(first, float64(r.firstPlan))
			}
			line := func(name string, v []float64) {
				t.Logf("  %-46s median %6.1f   (10 %%: %6.1f, 90 %%: %6.1f)", name, simQuantile(v, 0.5), simQuantile(v, 0.1), simQuantile(v, 0.9))
			}
			t.Logf("%s, %d runs, debate rules %d", h.name, runs, simRules(t))
			t.Logf("  objections: %d raised, %d answered (%.0f %%); votes against: %d, answered: %d",
				sum.raised, sum.answered, 100*float64(sum.answered)/float64(max(1, sum.raised)), sum.votesAgainst, sum.votesAnswered)
			line("% answered, by run", share)
			line("delay before the answer, in turns", delayT)
			line("delay before the answer, in minutes", p90)
			line("answers of the target per objection answered", exch)
			line("debate turns per objection answered", cost)
			line("loops (votes settled)", loops)
			line("  of which adopted", adopted)
			line("loops per 100 turns", per100)
			line("turns played", turns)
			line("turns before the first plan adopted", first)
			line("speaking acts, most minus least", gapA)
			line("debate turns, most minus least", gapT)
			t.Logf("  turns by kind: %v", sum.kinds)
			t.Logf("  ended: %v", ends)
			t.Logf("  refused by the tools: %v", sum.refused)
			if simRules(t) > 0 && 10*sum.answered < 8*sum.raised { // the point of the right to answer; the target is 90 %
				t.Errorf("only %d objections out of %d were answered", sum.answered, sum.raised)
			}
		})
	}
}

// simRules is the version of the debate rules of this engine, 0 before them.
func simRules(t *testing.T) int {
	w := newWorld(t)
	view := w.s.View
	w.s.View = func() mesh.View { v := view(); v.Machines[0].Self = true; return v }
	w.s.Launch = func(string) error { return nil }
	w.post("/office/essaims", map[string]any{"but": "x", "essaim": "villa", "nombre": 2, "modele": "haiku", "droits": "fichiers", "tours": 9, "ensemble": 1})
	m := &sim{world: w}
	return m.board().Auto.Debate
}
