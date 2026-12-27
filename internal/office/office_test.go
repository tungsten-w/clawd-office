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
	w.want("ada", "dire", `{"a":"bob","texte":"tu touches à la config ?"}`, 200, "Envoyé à bob")
	w.want("ada", "dire", `{"a":"Bob","texte":"et au README ?"}`, 200)
	if len(w.told) != 1 || !strings.HasPrefix(w.told[0], "bob [clawd-office") || strings.Contains(w.told[0], "config") {
		t.Error("one notice, without the content:", w.told)
	}
	got := w.want("bob", "lire", "", 200, "pas de l'utilisateur", "ada (agent)", "la config ?", "README")
	if strings.Index(got, "config") > strings.Index(got, "README") {
		t.Error("order")
	}
	w.want("bob", "lire", "", 200, "Aucun nouveau message")
	w.want("eve", "lire", "", 200, "Aucun nouveau message")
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
	w.want("eve", "lire", "", 200, "l'utilisateur", "pause")
	// All this survives a restart.
	if s := New(w.view, nil, w.s.Path); len(s.st.Messages) != len(w.s.st.Messages) || len(s.unread("helium/sid-bob")) == 0 {
		t.Error("lost")
	}
}

func TestIdentity(t *testing.T) {
	w := newWorld(t, "ada", "bob")
	// After /clear the environment still has the old id: the process counts,
	// the closest first.
	if _, s := w.post("/office/op/qui_fait_quoi", map[string]any{"machine": "helium", "sid": "old", "pids": []int{7, 101, 100}}); !strings.Contains(s, "- bob (helium, projet demo) : disponible, c'est toi") {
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
	w.want("ada", "annoncer", `{"texte":"je refais la reconnaissance vocale","fichiers":["internal/voice/"]}`, 200, "Personne d'autre")
	w.want("bob", "annoncer", `{"texte":"nouvelle icône du menu","fichiers":["web/menu.js"]}`, 200, "Personne d'autre")
	w.want("eve", "annoncer", `{"texte":"petit nettoyage","fichiers":["./internal/voice/cert.go"]}`, 200, "Attention", "ada", "mêmes fichiers")
	// The hook sees it without any announce, and says it once.
	ask := map[string]any{"machine": "helium", "sid": "sid-bob", "texte": "améliore la reconnaissance vocale en direct"}
	if _, s := w.post("/office/demande", ask); !strings.Contains(s, "ada") || !strings.Contains(s, "sujet proche") {
		t.Error(s)
	}
	if _, s := w.post("/office/demande", ask); s != "" {
		t.Error("said twice:", s)
	}
	w.want("ada", "qui_fait_quoi", "", 200, "bob (helium, projet demo) : disponible — améliore la reconnaissance vocale")
	w.want("ada", "annoncer", `{"texte":""}`, 200)
	if strings.Contains(w.want("bob", "qui_fait_quoi", "", 200), "je refais") {
		t.Error("ada is done")
	}
}

func TestSwarm(t *testing.T) {
	w := newWorld(t, "ada", "bob", "eve")
	w.want("ada", "essaim_creer", `{"essaim":"a b","but":"x"}`, 422)
	w.want("ada", "essaim_creer", `{"essaim":"site","but":"x","taches":[{"texte":"a","apres":[1]}]}`, 422, "avant elle")
	w.want("ada", "essaim_creer", `{"essaim":"site","but":"refaire le site","taches":[{"texte":"maquette"},{"texte":"textes"},{"texte":"assembler","apres":[1,2]}],"inviter":["bob","zoe"]}`, 200, "Invité : bob", "Pas invité : zoe", "attend les tâches 1 2")
	w.want("bob", "essaim_prendre", `{"essaim":"site"}`, 422, "rejoins")
	w.want("bob", "lire", "", 200, "refaire le site")
	w.want("bob", "essaim_rejoindre", `{"essaim":"Site"}`, 200)
	w.want("eve", "essaim_rejoindre", `{"essaim":"site"}`, 200)
	w.want("bob", "essaim_prendre", "", 200, "Tâche 1", "maquette")
	w.want("bob", "essaim_prendre", "", 200, "déjà")
	w.want("eve", "essaim_prendre", "", 200, "Tâche 2")
	w.want("ada", "essaim_prendre", "", 200, "Aucune tâche libre")
	w.want("ada", "essaim_finir", `{"tache":1,"resultat":"x"}`, 422)
	w.want("bob", "essaim_finir", `{"resultat":"maquette.png"}`, 200)
	w.told = nil
	w.want("eve", "essaim_finir", `{"resultat":"textes.md"}`, 200, "essaim_prendre")
	if len(w.told) != 1 || !strings.Contains(w.told[0], "tâches sont libres") {
		t.Error("one free task, one agent told:", w.told)
	}
	w.want("bob", "essaim_prendre", "", 200, "assembler", "maquette.png", "textes.md")
	// bob leaves: the task is free again after a while.
	w.mu.Lock()
	w.list = append(w.list[:1:1], w.list[2])
	w.mu.Unlock()
	w.want("eve", "essaim_prendre", "", 200, "Aucune tâche libre")
	w.now = w.now.Add(3 * time.Minute)
	w.want("eve", "essaim_prendre", "", 200, "assembler")
	w.want("eve", "essaim_fermer", "", 422, "seul ada")
	w.want("eve", "essaim_finir", `{"resultat":"en ligne"}`, 200, "ada est prévenu")
	w.want("ada", "lire", "", 200, "Toutes les tâches")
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
				if !strings.HasPrefix(s, "Tâche ") {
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
