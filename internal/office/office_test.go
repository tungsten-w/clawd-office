package office

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

const token = "0123456789abcdef0123"

type world struct {
	*testing.T
	s    *Service
	mux  *http.ServeMux
	mu   sync.Mutex
	list []mesh.Agent
	told []string // "sid text"
	now  time.Time
}

func (w *world) view() mesh.View {
	w.mu.Lock()
	defer w.mu.Unlock()
	return mesh.View{Machines: []mesh.Machine{{Name: "helium", Online: true, Agents: append([]mesh.Agent{}, w.list...)}}}
}

func newWorld(t *testing.T, names ...string) *world {
	w := &world{T: t, now: time.Now()}
	for i, n := range names {
		w.list = append(w.list, mesh.Agent{Agent: claudestate.Agent{SessionID: "sid-" + n, Name: n, Project: "demo", PID: 100 + i, State: claudestate.Idle}})
	}
	d := t.TempDir()
	tok := filepath.Join(d, "talk.token")
	os.WriteFile(tok, []byte(token), 0o600)
	w.s = New(w.view, func(_, _, sid, text string) {
		w.mu.Lock()
		w.told = append(w.told, strings.TrimPrefix(sid, "sid-")+" "+text)
		w.mu.Unlock()
	}, DefaultPath(tok))
	w.s.now = func() time.Time { return w.now }
	w.mux = http.NewServeMux()
	w.s.Register(w.mux, talk.Gate{TokenPath: tok})
	return w
}

func (w *world) post(path string, v map[string]any) (int, string) {
	b, _ := json.Marshal(v)
	r := httptest.NewRequest("POST", path, strings.NewReader(string(b)))
	r.Header.Set(talk.Header, token)
	rec := httptest.NewRecorder()
	w.mux.ServeHTTP(rec, r)
	var res struct{ Texte string }
	if json.Unmarshal(rec.Body.Bytes(), &res) == nil {
		return rec.Code, res.Texte
	}
	return rec.Code, rec.Body.String()
}

// do is a tool used by an agent.
func (w *world) do(who, op, args string) (int, string) {
	v := map[string]any{}
	if args != "" {
		if err := json.Unmarshal([]byte(args), &v); err != nil {
			w.Fatal(args, err)
		}
	}
	v["machine"], v["sid"] = "helium", "sid-"+who
	return w.post("/office/op/"+op, v)
}

func (w *world) want(who, op, args string, code int, parts ...string) string {
	w.Helper()
	c, text := w.do(who, op, args)
	if c != code {
		w.Errorf("%s %s: %d %s", who, op, c, text)
	}
	for _, p := range parts {
		if !strings.Contains(text, p) {
			w.Errorf("%s %s: no %q in\n%s", who, op, p, text)
		}
	}
	return text
}

func TestMessages(t *testing.T) {
	w := newWorld(t, "ada", "bob", "eve")
	w.want("ada", "dire", `{"a":"bob","texte":"tu touches à la config ?"}`, 200, "Sent to bob")
	w.want("ada", "dire", `{"a":"Bob","texte":"et au README ?"}`, 200)
	if len(w.told) != 1 || !strings.HasPrefix(w.told[0], "bob [clawd-office") || strings.Contains(w.told[0], "config") {
		t.Error("one notice, without the content:", w.told)
	}
	got := w.want("bob", "lire", "", 200, "not from the user", "ada (agent)", "la config ?", "README")
	if strings.Index(got, "config") > strings.Index(got, "README") {
		t.Error("order")
	}
	w.want("bob", "lire", "", 200, "No new messages")
	w.want("eve", "lire", "", 200, "No new messages")
	w.want("ada", "dire", `{"a":"zoe","texte":"x"}`, 422, "ada, bob, eve")
	w.want("ada", "dire", `{"a":"ada","texte":"x"}`, 422)
	w.want("zoe", "lire", "", 403) // unknown session
	// A group is not woken up.
	w.told = nil
	w.want("ada", "dire", `{"a":"projet:demo","texte":"je publie"}`, 200, "2 agents")
	if len(w.told) != 0 {
		t.Error(w.told)
	}
	// It comes with the next request of the user, once.
	if _, s := w.post("/office/demande", map[string]any{"machine": "helium", "sid": "sid-eve", "texte": "salut"}); !strings.Contains(s, "je publie") {
		t.Error(s)
	}
	if _, s := w.post("/office/demande", map[string]any{"machine": "helium", "sid": "sid-eve", "texte": "encore"}); s != "" {
		t.Error(s)
	}
	// Two agents cannot go on for ever; later they can again.
	n := 0
	for range 20 {
		if c, _ := w.do("bob", "dire", `{"a":"ada","texte":"merci"}`); c == 200 {
			n++
		}
	}
	if n != perPair {
		t.Error("messages sent:", n)
	}
	w.now = w.now.Add(2 * time.Hour)
	w.want("bob", "dire", `{"a":"ada","texte":"re"}`, 200)
	// The user, from the page.
	if c, s := w.post("/office/message", map[string]any{"a": "tous", "texte": "pause"}); c != 204 {
		t.Error(c, s)
	}
	w.want("eve", "lire", "", 200, "the user", "pause")
	// All this survives a restart.
	if s := New(w.view, nil, w.s.Path); len(s.st.Messages) != len(w.s.st.Messages) || len(s.unread("helium/sid-bob")) == 0 {
		t.Error("lost")
	}
}

func TestIdentity(t *testing.T) {
	w := newWorld(t, "ada", "bob")
	// After /clear the environment still has the old id: the process counts,
	// the closest first.
	if _, s := w.post("/office/op/qui_fait_quoi", map[string]any{"machine": "helium", "sid": "old", "pids": []int{7, 101, 100}}); !strings.Contains(s, "- bob (helium, project demo): available, that is you") {
		t.Error(s)
	}
	r := httptest.NewRequest("GET", "/office", nil)
	rec := httptest.NewRecorder()
	w.mux.ServeHTTP(rec, r)
	if rec.Code != 401 {
		t.Error("open to anybody:", rec.Code)
	}
}

func TestWait(t *testing.T) {
	w := newWorld(t, "ada", "bob")
	got := make(chan string)
	go func() { _, s := w.do("bob", "lire", `{"attendre":20}`); got <- s }()
	for w.s.isWaiting("helium/sid-bob") == false {
		time.Sleep(5 * time.Millisecond)
	}
	w.want("ada", "dire", `{"a":"bob","texte":"voilà"}`, 200)
	select {
	case s := <-got:
		if !strings.Contains(s, "voilà") {
			t.Error(s)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("still waiting")
	}
	if len(w.told) != 0 {
		t.Error("was listening, needs no notice:", w.told)
	}
}

func (s *Service) isWaiting(k string) bool { s.mu.Lock(); defer s.mu.Unlock(); return s.waiting[k] > 0 }

func TestDuplicates(t *testing.T) {
	w := newWorld(t, "ada", "bob", "eve")
	w.want("ada", "annoncer", `{"texte":"je refais la reconnaissance vocale","fichiers":["internal/voice/"]}`, 200, "Nobody else")
	w.want("bob", "annoncer", `{"texte":"nouvelle icône du menu","fichiers":["web/menu.js"]}`, 200, "Nobody else")
	w.want("eve", "annoncer", `{"texte":"petit nettoyage","fichiers":["./internal/voice/cert.go"]}`, 200, "Careful", "ada", "same files")
	// The hook sees it without any announce, and says it once.
	ask := map[string]any{"machine": "helium", "sid": "sid-bob", "texte": "améliore la reconnaissance vocale en direct"}
	if _, s := w.post("/office/demande", ask); !strings.Contains(s, "ada") || !strings.Contains(s, "similar subject") {
		t.Error(s)
	}
	if _, s := w.post("/office/demande", ask); s != "" {
		t.Error("said twice:", s)
	}
	w.want("ada", "qui_fait_quoi", "", 200, "bob (helium, project demo): available — améliore la reconnaissance vocale")
	w.want("ada", "annoncer", `{"texte":""}`, 200)
	if strings.Contains(w.want("bob", "qui_fait_quoi", "", 200), "je refais") {
		t.Error("ada is done")
	}
}

func TestSwarm(t *testing.T) {
	w := newWorld(t, "ada", "bob", "eve")
	w.want("ada", "essaim_creer", `{"essaim":"a b","but":"x"}`, 422)
	w.want("ada", "essaim_creer", `{"essaim":"site","but":"x","taches":[{"texte":"a","apres":[1]}]}`, 422, "before it")
	w.want("ada", "essaim_creer", `{"essaim":"site","but":"refaire le site","taches":[{"texte":"maquette"},{"texte":"textes"},{"texte":"assembler","apres":[1,2]}],"inviter":["bob","zoe"]}`, 200, "Invited: bob", "Not invited: zoe", "waits for tasks 1 2")
	w.want("bob", "essaim_prendre", `{"essaim":"site"}`, 422, "join")
	w.want("bob", "lire", "", 200, "refaire le site")
	w.want("bob", "essaim_rejoindre", `{"essaim":"Site"}`, 200)
	w.want("eve", "essaim_rejoindre", `{"essaim":"site"}`, 200)
	w.want("bob", "essaim_prendre", "", 200, "Task 1", "maquette", "OpenCode helpers")
	w.want("bob", "essaim_prendre", "", 200, "already")
	w.want("eve", "essaim_prendre", "", 200, "Task 2")
	w.want("ada", "essaim_prendre", "", 200, "No free task")
	w.want("ada", "essaim_finir", `{"tache":1,"resultat":"x"}`, 422)
	w.want("bob", "essaim_finir", `{"resultat":"maquette.png"}`, 200)
	w.told = nil
	w.want("eve", "essaim_finir", `{"resultat":"textes.md"}`, 200, "essaim_prendre")
	if len(w.told) != 1 || !strings.Contains(w.told[0], "tasks are free") {
		t.Error("one free task, one agent told:", w.told)
	}
	w.want("bob", "essaim_prendre", "", 200, "assembler", "maquette.png", "textes.md")
	// bob leaves: the task is free again after a while.
	w.mu.Lock()
	w.list = append(w.list[:1:1], w.list[2])
	w.mu.Unlock()
	w.want("eve", "essaim_prendre", "", 200, "No free task")
	w.now = w.now.Add(3 * time.Minute)
	w.want("eve", "essaim_prendre", "", 200, "assembler")
	w.want("eve", "essaim_fermer", "", 422, "seul ada")
	w.want("eve", "essaim_finir", `{"resultat":"en ligne"}`, 200, "ada has been told")
	w.want("ada", "lire", "", 200, "All tasks")
	w.want("ada", "essaim_fermer", "", 200, "3/3")
	w.want("ada", "essaim_voir", `{"essaim":"site"}`, 422)
}

// Many agents at once: each task goes to one of them.
func TestSwarmRace(t *testing.T) {
	names := []string{}
	for i := range 12 {
		names = append(names, fmt.Sprint("a", i, "x"))
	}
	w := newWorld(t, names...)
	tasks := []string{}
	for i := range 40 {
		tasks = append(tasks, fmt.Sprintf(`{"texte":"t%d"}`, i))
	}
	w.want(names[0], "essaim_creer", `{"essaim":"s","but":"b","taches":[`+strings.Join(tasks, ",")+`]}`, 200)
	var mu sync.Mutex
	done := map[string]int{}
	var wg sync.WaitGroup
	for _, n := range names {
		wg.Add(1)
		go func() {
			defer wg.Done()
			w.do(n, "essaim_rejoindre", `{"essaim":"s"}`)
			for {
				_, s := w.do(n, "essaim_prendre", "")
				if !strings.HasPrefix(s, "Task ") {
					return
				}
				mu.Lock()
				done[strings.Fields(s)[1]]++
				mu.Unlock()
				w.do(n, "essaim_finir", `{"resultat":"ok"}`)
			}
		}()
	}
	wg.Wait()
	if len(done) != 40 {
		t.Error("tasks done:", len(done))
	}
	for k, n := range done {
		if n != 1 {
			t.Error("task", k, "done", n, "times")
		}
	}
}

func TestCancelledRead(t *testing.T) {
	w := newWorld(t, "ada", "bob")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	w.want("ada", "dire", `{"a":"bob","texte":"important"}`, 200)
	r := httptest.NewRequest("POST", "/office/op/lire", strings.NewReader(`{"machine":"helium","sid":"sid-bob"}`)).WithContext(ctx)
	r.Header.Set(talk.Header, token)
	w.mux.ServeHTTP(httptest.NewRecorder(), r)
	w.want("bob", "lire", "", 200, "important") // not lost
}

// While the tracks are sealed no tool shows the words of the others; the
// user's pass, and nothing is lost when they open.
func TestSealKeptByTheTools(t *testing.T) {
	f := launched(t, 3, 3, 100, nil)
	a, b, c := f.sids[0], f.sids[1], f.sids[2]
	f.as(a, "essaim_cadrer", `{"compris":"villa","criteres":["un","deux","trois"]}`, 200)
	f.as(a, "essaim_piste", `{"titre":"puits canadien","texte":"secret zéro"}`, 200)
	f.as(a, "annoncer", `{"texte":"creuser secret galerie"}`, 200)
	f.as(a, "dire", `{"a":"essaim:villa","texte":"secret zéro"}`, 422, "sealed")
	f.as(a, "dire", `{"a":"Basile","texte":"secret zéro"}`, 422, "sealed")
	// One that was there anyway, and one of the user.
	f.s.st.Messages = append(f.s.st.Messages, &Message{ID: "x", From: f.key(0), FromName: "Alba", To: "essaim:villa", ToName: "swarm villa", Text: "secret zéro", Created: f.now, For: []string{f.key(1), f.key(2)}})
	f.post("/office/message", map[string]any{"a": "essaim:villa", "texte": "avec piscine"})
	// Alba and Basile have a process now: they show among the agents online.
	f.mu.Lock()
	f.list = append(f.list, mesh.Agent{Agent: claudestate.Agent{SessionID: a, PID: 900, State: claudestate.Working}}, mesh.Agent{Agent: claudestate.Agent{SessionID: b, PID: 901, State: claudestate.Working}})
	f.mu.Unlock()
	for _, x := range [][2]string{{"essaim_voir", `{}`}, {"qui_fait_quoi", `{}`}, {"annoncer", `{"texte":"creuser secret galerie"}`}, {"lire", `{}`}, {"lire", `{}`}} {
		if s := f.as(b, x[0], x[1], 200); strings.Contains(s, "secret") || strings.Contains(s, "puits") {
			t.Errorf("%s shows through the seal:\n%s", x[0], s)
		} else if x[0] == "essaim_voir" && (!strings.Contains(s, "1 tracks sealed") || !strings.Contains(s, "2. deux")) {
			t.Errorf("no state of the debate:\n%s", s)
		}
	}
	if _, s := f.post("/office/demande", map[string]any{"machine": "helium", "sid": c, "texte": "First turn of the day"}); strings.Contains(s, "secret") || !strings.Contains(s, "avec piscine") {
		t.Errorf("the hook: %s", s)
	}
	f.as(b, "essaim_piste", `{"titre":"brise-soleil","texte":"t"}`, 200)
	f.as(c, "essaim_piste", `{"titre":"patio","texte":"t"}`, 200)
	f.as(b, "lire", `{}`, 200, "secret zéro")
	f.as(b, "essaim_voir", `{}`, 200, "puits canadien", "une villa climatisée")
	f.as(b, "qui_fait_quoi", `{}`, 200, "creuser secret galerie")
}

// lire says the tone, the target and the number; envers is one real member.
func TestDebateMessages(t *testing.T) {
	f := launched(t, 3, 3, 100, nil)
	f.open()
	a, b, c := f.sids[0], f.sids[1], f.sids[2]
	f.as(a, "dire", `{"a":"essaim:villa","texte":"non","ton":"objection","envers":"Hugo et Rose"}`, 422, "envers", "Alba, Basile, Chloé")
	f.as(a, "dire", `{"a":"essaim:villa","texte":"trop cher","ton":"objection","envers":"bas"}`, 200, "essaim_objecter")
	f.as(a, "essaim_objecter", `{"piste":2,"critere":2,"texte":"et le prix ?"}`, 200)
	f.as(b, "lire", `{}`, 200, "[tone: objection, to you]\ntrop cher", "[objection 1, tone: objection, to you]\n")
	f.as(c, "lire", `{}`, 200, "[tone: objection, to Basile]\ntrop cher", "[objection 1, tone: objection, to Basile]\n")
	f.as(b, "essaim_voir", `{}`, 200, "et le prix ?", "your turn to answer")
	f.as(b, "essaim_repondre", `{"objection":1,"position":"concede","texte":"oui"}`, 422, "change")
	f.as(b, "essaim_repondre", `{"objection":1,"position":"concede","texte":"oui","change":"moins de verre"}`, 200)
	f.as(a, "lire", `{}`, 200, "[objection 1, tone: accord, to you]\n", "moins de verre")
	// The copies of the register do not use up the messages of an hour.
	for range perSender {
		f.s.st.Messages = append(f.s.st.Messages, &Message{ID: "o", From: f.key(0), To: "essaim:villa", Text: "x", Created: f.now, Objection: 1})
	}
	f.as(a, "dire", `{"a":"essaim:villa","texte":"encore là"}`, 200)
}

// The text of a task is kept whole or refused, never cut.
func TestLongTask(t *testing.T) {
	w := newWorld(t, "ada")
	long := strings.Repeat("é", 400) + " fin" // more than maxLine, less than maxPiece
	w.want("ada", "essaim_creer", `{"essaim":"site","but":"x","taches":[{"texte":"`+long+`"}]}`, 200, long)
	w.want("ada", "essaim_ajouter", `{"taches":[{"texte":"ok"},{"texte":"`+strings.Repeat("a", maxPiece+1)+`"}]}`, 422, "too long", "1000 at most")
	if n := len(w.s.st.Swarms[0].Tasks); n != 1 {
		t.Error("half added:", n)
	}
	f := launched(t, 2, 1, 100, nil)
	f.sw.Auto.Debate = 0
	f.as(f.sids[0], "essaim_proposer", `{"texte":"p","taches":[{"texte":"`+strings.Repeat("a", maxPiece+1)+`"}]}`, 422, "too long")
	f.as(f.sids[0], "essaim_proposer", `{"texte":"p","taches":[{"texte":"`+long+`"}]}`, 200)
	f.as(f.sids[1], "essaim_voter", `{"proposition":1,"pour":true}`, 200, "adopted")
	f.as(f.sids[1], "essaim_prendre", `{}`, 200, long)
}

// A board of before the debate: a vote under way, with a task longer than
// what is accepted today, still ends, and the board survives a new save.
func TestOldBoardGoesOn(t *testing.T) {
	f := launched(t, 2, 1, 100, nil)
	long := strings.Repeat("b", maxPiece+200)
	old := `{"works":{},"messages":[{"id":"m","from":"helium/a","from_name":"Alba","to":"essaim:villa","to_name":"essaim villa","text":"bonjour","tone":"idee","created":"` + f.now.Format(time.RFC3339) + `","for":["helium/b"]}],
		"swarms":[{"name":"villa","goal":"b","lead":"","lead_name":"","members":{"helium/a":"Alba","helium/b":"Basile"},"tasks":[],"created":"2026-12-01T10:00:00Z",
		"proposals":[{"id":1,"by":"helium/a","by_name":"Alba","text":"p","tasks":[{"texte":"` + long + `"}],"votes":{"helium/a":{"name":"Alba","yes":true}},"created":"2026-12-01T10:00:00Z"}],
		"auto":{"machine":"helium","model":"haiku","rights":"fichiers","at_once":1,"turns":9,"max":100,"peers":[
		{"key":"helium/a","sid":"a","name":"Alba","angle":"x","turns":3},{"key":"helium/b","sid":"b","name":"Basile","angle":"y","turns":3}]}}]}`
	if err := os.WriteFile(f.s.Path, []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	f.s.st = New(f.view, nil, f.s.Path).st
	f.as("b", "lire", `{}`, 200, "[tone: idee]\nbonjour") // nothing is sealed there
	f.as("b", "dire", `{"a":"essaim:villa","texte":"d'accord","envers":"Alba"}`, 200)
	f.as("b", "essaim_voir", `{}`, 200, "Proposal 1")
	f.as("b", "essaim_voter", `{"proposition":1,"pour":true}`, 200, "The plan is adopted")
	f.as("b", "essaim_objecter", `{"texte":"trop long","envers":"Alba"}`, 200)
	f.s.st = New(f.view, nil, f.s.Path).st
	sw := f.s.st.Swarms[0]
	if len(sw.Tasks) != 1 || sw.Tasks[0].Text != long || sw.Auto.objection(1) == nil || !sw.Auto.Planned {
		t.Errorf("lost in the reload: %+v %+v", sw.Tasks, sw.Auto)
	}
}

func TestCodexServerIdentity(t *testing.T) {
	w := newWorld(t, "ada", "bob")
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // test just the first lookup
	w.list[0].AppServerPID = 42
	q := &Request{Machine: "helium", PIDs: []int{42, 1}}
	if a, ok := w.s.identify(ctx, q); !ok || a.Name != "ada" {
		t.Fatal(a, ok)
	}
	w.list[1].AppServerPID = 42
	if _, ok := w.s.identify(ctx, q); ok {
		t.Fatal("ambiguous app-server")
	}
	q.SID = "sid-bob"
	if a, ok := w.s.identify(ctx, q); !ok || a.Name != "bob" {
		t.Fatal(a, ok)
	}
	q.SID = "stale"
	w.list[1].AppServerPID = 0
	if _, ok := w.s.identify(ctx, q); ok {
		t.Fatal("stale thread")
	}
}

// Neither its work nor a swarm that the agents opened keeps a session out.
func TestDeployedFromElsewhere(t *testing.T) {
	w := newWorld(t, "ada", "bob")
	w.s.Launch = func(string) error { return nil }
	w.want("ada", "essaim_creer", `{"essaim":"own","but":"Search","taches":[{"texte":"Read"},{"texte":"Write"}]}`, 200)
	w.list[0].State = claudestate.Working
	launch := func(name string) int {
		code, _ := w.post("/office/essaims", map[string]any{"essaim": name, "but": "Review", "keys": []string{"helium/sid-ada"}, "nombre": 2, "tours": 120, "modele": "haiku", "droits": "fichiers"})
		return code
	}
	if code := launch("demo"); code != 204 {
		t.Fatal(code)
	}
	if code := launch("again"); code != 409 {
		t.Fatal("held by a launched swarm", code)
	}
	own, demo := w.s.st.Swarms[0], w.s.st.Swarms[1]
	if got, err := w.s.member(Agent{Key: "helium/sid-ada"}, ""); err != nil || got != demo {
		t.Fatal(got, err)
	}
	w.list[0].State = claudestate.Idle
	n := len(w.told)
	w.s.rouse(own, "")
	if len(w.told) != n {
		t.Fatal("woken for the other swarm", w.told)
	}
}

func TestDeployedRoster(t *testing.T) {
	w := newWorld(t, "ada", "bob", "eve", "dan", "busy", "limited")
	for i, v := range []string{"opencode", "opencode", "claude", "codex"} {
		w.list[i].Provider = v
	}
	w.list[4].State = claudestate.Error
	w.list[5].Limited = true
	w.s.Launch = func(string) error { return nil }
	post := func(name string, keys ...string) int {
		code, _ := w.post("/office/essaims", map[string]any{"essaim": name, "but": "Review", "keys": keys, "nombre": 5, "ensemble": 2, "tours": 120, "modele": "haiku", "droits": "fichiers", "criteres": "Tests pass"})
		return code
	}
	a, b := "helium/sid-ada", "helium/sid-bob"
	for _, key := range []string{a, "helium/sid-busy", "helium/sid-limited", "missing"} {
		if post("demo", a, key) != 409 || len(w.told) != 0 {
			t.Fatal(key)
		}
	}
	if code := post("demo", a, b, "helium/sid-eve", "helium/sid-dan"); code != 204 {
		t.Fatal(code)
	}
	if post("other", a, b) != 409 {
		t.Fatal("double booking")
	}
	sw := w.s.st.Swarms[0]
	if len(sw.Auto.Peers) != 5 || sw.Auto.Coordinator != a || sw.Auto.Peers[3].Provider != "codex" || sw.Auto.Peers[4].Deployed {
		t.Fatal(sw.Auto)
	}
	tick := func() EngineReply { return w.s.engine(sw, &EngineAsk{Free: 5, Dir: "/swarm"}) }
	if r := tick(); len(r.Turns) != 0 || len(w.told) != 1 || !strings.HasPrefix(w.told[0], "ada ") || r.Model != "haiku" {
		t.Fatal(r, w.told)
	}
	w.want("ada", "lire", "", 200, "Review", "essaim_cadrer", "Tests pass", "/swarm", "No shell commands")
	w.want("ada", "essaim_cadrer", `{"compris":"Review the files"}`, 200)
	tick()
	w.now = w.now.Add(7 * time.Second)
	tick()
	if len(w.told) != 3 {
		t.Fatal(w.told)
	}
	tick()
	if len(w.told) != 3 {
		t.Fatal("exceeded parallel limit")
	}
	w.now = w.now.Add(3 * time.Minute)
	if !tick().Paused {
		t.Fatal("unread turns must pause")
	}
}

// An agent that moves to another machine keeps its swarm, task and messages.
func TestFollow(t *testing.T) {
	w := newWorld(t, "ada", "bob")
	w.want("ada", "essaim_creer", `{"essaim":"attic","but":"ranger","taches":[{"texte":"trier"},{"texte":"jeter"}]}`, 200)
	w.want("ada", "essaim_prendre", "", 200, "Task 1")
	w.want("bob", "dire", `{"a":"ada","texte":"garde la lampe"}`, 200)
	there := mesh.Machine{Name: "neon", Online: true}
	view := w.s.View
	w.s.View = func() mesh.View {
		v := view()
		v.Machines = append(v.Machines, there)
		return v
	}
	member := func() string {
		w.s.mu.Lock()
		defer w.s.mu.Unlock()
		w.s.tend(w.s.agents())
		sw := w.s.st.Swarms[0]
		if len(sw.Members) != 1 || sw.Members[sw.Lead] != sw.LeadName || sw.Tasks[0].By != sw.Lead {
			t.Errorf("%+v %+v", sw, sw.Tasks[0])
		}
		return sw.Lead + " " + sw.LeadName
	}
	there.Agents = append(there.Agents, w.list[0])
	if got := member(); got != "helium/sid-ada ada-sid-" { // open on both: nothing moves
		t.Error(got)
	}
	w.list = w.list[1:]
	there.Agents[0].Name = "hugo"
	if got := member(); got != "neon/sid-ada hugo" {
		t.Error(got)
	}
	if c, text := w.post("/office/op/lire", map[string]any{"machine": "neon", "sid": "sid-ada"}); c != 200 || !strings.Contains(text, "la lampe") {
		t.Error(c, text)
	}
	w.want("bob", "dire", `{"a":"hugo","texte":"merci"}`, 200, "Sent to hugo")
}

// Codex ids begin with the date: the end tells two sessions of one name apart.
func TestSameNameCodex(t *testing.T) {
	w := newWorld(t, "ada", "ada")
	for i, id := range []string{"codex-01a2c313-000001", "codex-01a2c313-000002"} {
		w.list[i].Provider, w.list[i].SessionID = "codex", id
	}
	if l := w.s.agents(); l[0].Name != "ada-000001" || l[1].Name != "ada-000002" {
		t.Error(l[0].Name, l[1].Name)
	}
}

// An agent outside a launched swarm is told why it cannot write to a member.
func TestWriteAcrossSwarm(t *testing.T) {
	w := newWorld(t, "ada", "bob")
	w.s.st.Swarms = []*Swarm{{Name: "villa", Members: map[string]string{"helium/sid-bob": "Chloé"}, Auto: &Auto{Peers: []*Peer{{Key: "helium/sid-bob", Name: "Chloé"}}}}}
	w.want("ada", "dire", `{"a":"Chloé","texte":"salut"}`, 422, "is online, but")
}
