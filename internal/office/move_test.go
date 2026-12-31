package office

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

const moving = "aaaaaaaa-0000-4000-8000-000000000001"

// station answers as the daemon of a machine, and notes what it is asked.
type station struct {
	mu   sync.Mutex
	name string
	log  *[]string
	bad  map[string]string // "METHOD last/words" -> error
	got  string
}

func (d *station) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if r.Header.Get(talk.Header) != token {
		http.Error(w, "bad token", 401)
		return
	}
	l := strings.Split(r.URL.Path, "/")
	what := r.Method + " " + l[len(l)-1]
	*d.log = append(*d.log, d.name+" "+what)
	if why := d.bad[what]; why != "" {
		http.Error(w, why, 409)
		return
	}
	say := func(v any) { json.NewEncoder(w).Encode(v) }
	switch what {
	case "GET move":
		say(map[string]any{"version": 1, "agents": []string{"claude"}})
	case "GET info":
		say(talk.Baggage{Agent: "claude", Name: moving + ".jsonl", Size: 5, Sum: strings.Repeat("a", 64)})
	case "GET folder":
		say(map[string]any{"path": "/home/n/work", "exists": r.URL.Query().Get("path") == "~/work"})
	case "GET file":
		io.WriteString(w, "plum\n")
	case "POST file":
		b, _ := io.ReadAll(r.Body)
		d.got = string(b) + r.Header.Get(talk.SumHeader)[:3]
	case "POST open":
		say(map[string]string{"tmux": "claude-1234"})
	case "GET start":
		say(talk.Starting{State: "ready"})
	}
}

func TestMoveAgent(t *testing.T) {
	setup := func() (*world, *station, *station, *[]string) {
		w := newWorld(t, "ada")
		w.list[0].SessionID = moving
		view := w.s.View
		w.s.View = func() mesh.View {
			v := view()
			v.Machines[0].Self = true
			v.Machines = append(v.Machines, mesh.Machine{Name: "neon", Online: true}, mesh.Machine{Name: "xenon"})
			return v
		}
		log := &[]string{}
		a, b := &station{name: "helium", log: log, bad: map[string]string{}}, &station{name: "neon", log: log, bad: map[string]string{}}
		ha, hb := httptest.NewServer(a), httptest.NewServer(b)
		t.Cleanup(ha.Close)
		t.Cleanup(hb.Close)
		w.s.Base, w.s.Token = ha.URL, func() string { return token }
		w.s.Locate = func(m string) (string, bool, bool) {
			return strings.TrimPrefix(hb.URL, "http://"), m == "helium", m == "helium" || m == "neon"
		}
		return w, a, b, log
	}
	run := func(w *world) move {
		m, err := w.s.startMove("helium/"+moving, "neon", "~/work")
		if err != nil {
			t.Fatal(err)
		}
		for range 300 {
			w.s.moves.mu.Lock()
			x := *w.s.moves.list[0]
			w.s.moves.mu.Unlock()
			if x.ID == m.ID && !x.ended.IsZero() {
				return x
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatal("never ends")
		return m
	}
	w, _, b, log := setup()
	if m := run(w); m.Step != "done" || m.Tmux != "claude-1234" || b.got != "plum\naaa" {
		t.Fatalf("%+v %q", m, b.got)
	}
	// Closed before it is read, and known as gone only once it is open there.
	if want := []string{"neon GET move", "helium GET info", "neon GET folder", "helium POST fire", "helium GET info", "helium GET file", "neon POST file", "neon POST open", "neon GET start", "helium POST gone"}; !slices.Equal(*log, want) {
		t.Error(*log)
	}
	// A refusal before it is closed changes nothing; after, it comes back.
	for what, closed := range map[string]bool{"neon GET move": false, "helium GET info": false, "neon GET folder": false, "helium POST fire": false, "neon POST file": true, "neon POST open": true} {
		w, a, b, log := setup()
		on, call, _ := strings.Cut(what, " ")
		map[string]*station{"helium": a, "neon": b}[on].bad[call] = "no way"
		m := run(w)
		if m.Step != "failed" || !m.Back || !strings.Contains(m.Why, "no way") {
			t.Errorf("%s: %+v", what, m)
		}
		if slices.Contains(*log, "helium POST rehire") != closed || slices.Contains(*log, "helium POST gone") {
			t.Error(what, *log)
		}
	}
	// Who may not leave, and where nobody goes.
	w, _, _, log = setup()
	no := func(why, to string) {
		t.Helper()
		if c, e := w.post("/office/moves", map[string]any{"key": "helium/" + moving, "to": to, "dir": "~/work"}); c != 409 || !strings.Contains(e, why) {
			t.Error(c, e)
		}
	}
	no("offline", "xenon")
	no("", "127.0.0.1:80/x")
	no("already on", "helium")
	w.list[0].State = claudestate.Working
	no("at work", "neon")
	w.list[0].State = claudestate.Idle
	// A launched swarm, with its engine, holds the session back.
	w.s.st.Swarms = []*Swarm{{Name: "villa", Members: map[string]string{"helium/" + moving: "ada"},
		Auto: &Auto{Peers: []*Peer{{Key: "helium/" + moving, Name: "ada"}}}}}
	no("villa", "neon")
	if len(*log) != 0 {
		t.Error(*log)
	}

	// A swarm the agents opened themselves does not: the session moves, and
	// stays one of its members until it shows on its new machine (TestFollow).
	w, _, _, _ = setup()
	w.s.st.Swarms = []*Swarm{{Name: "attic", Members: map[string]string{"helium/" + moving: "ada"}}}
	if m := run(w); m.Step != "done" {
		t.Fatalf("a self-opened swarm blocked the move: %+v", m)
	}
	w.s.mu.Lock()
	name := w.s.st.Swarms[0].Members["helium/"+moving]
	w.s.mu.Unlock()
	if name != "ada" {
		t.Error("the move took it out of its swarm")
	}
	r := httptest.NewRequest("POST", "/office/moves", strings.NewReader("{}"))
	rec := httptest.NewRecorder()
	w.mux.ServeHTTP(rec, r)
	if rec.Code != 401 {
		t.Error("open to all:", rec.Code)
	}
}
