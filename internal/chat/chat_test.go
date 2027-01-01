package chat

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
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

const (
	tok = "0123456789abcdef0123"
	sid = "0f1e2d3c-aaaa-bbbb-cccc-1234567890ab"
)

type fakeDir struct {
	mu            sync.Mutex
	online, found bool
	agent         mesh.Agent
	addr          string // of machine "iron"
}

func (d *fakeDir) set(f func()) { d.mu.Lock(); defer d.mu.Unlock(); f() }
func (d *fakeDir) Find(machine, _ string) (mesh.Agent, bool, bool, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.agent, true, d.online, d.found
}
func (d *fakeDir) Locate(name string) (string, bool, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.addr, name == "helium", name == "helium" || name == "iron"
}

type env struct {
	t     *testing.T
	dir   *fakeDir
	s     *Service
	ts    *httptest.Server
	tok   string
	mu    sync.Mutex
	got   []string // texts the daemon received
	reply int
}

func (e *env) texts() string { e.mu.Lock(); defer e.mu.Unlock(); return strings.Join(e.got, "|") }

// newEnv: helium is the local machine, its daemon logs what it receives.
func newEnv(t *testing.T) *env {
	e := &env{t: t, dir: &fakeDir{online: true, found: true}, tok: filepath.Join(t.TempDir(), "talk.token"), reply: 204}
	e.dir.agent.State = claudestate.Idle
	if err := os.WriteFile(e.tok, []byte(tok), 0o600); err != nil {
		t.Fatal(err)
	}
	e.start()
	return e
}

func (e *env) daemon() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /talk/{sid}/send", func(w http.ResponseWriter, r *http.Request) {
		var b struct{ Text string }
		json.NewDecoder(r.Body).Decode(&b)
		e.mu.Lock()
		defer e.mu.Unlock()
		if r.Header.Get(talk.Header) != tok {
			w.WriteHeader(401)
			return
		}
		e.got = append(e.got, b.Text)
		w.WriteHeader(e.reply)
	})
	mux.HandleFunc("GET /talk/{sid}/conversation", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"messages":[{"role":"user","text":"hello  there","time":%q}],"tmux":true}`, time.Now().Format(time.RFC3339Nano))
	})
	return mux
}

func (e *env) start() {
	ctx, cancel := context.WithCancel(context.Background())
	e.s = New(e.dir, e.daemon(), talk.Gate{TokenPath: e.tok})
	mux := http.NewServeMux()
	e.s.Register(mux)
	e.ts = httptest.NewServer(mux)
	done := make(chan struct{})
	go func() { e.s.Run(ctx); close(done) }()
	e.t.Cleanup(func() { cancel(); <-done; e.ts.CloseClientConnections(); e.ts.Close() })
}

func (e *env) do(method, path, token, body string) (int, string) {
	e.t.Helper()
	req, _ := http.NewRequest(method, e.ts.URL+path, strings.NewReader(body))
	req.Header.Set(talk.Header, token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func (e *env) post(machine, id, text string) {
	e.t.Helper()
	b, _ := json.Marshal(map[string]string{"id": id, "text": text})
	if c, r := e.do("POST", "/chat/"+machine+"/"+sid+"/messages", tok, string(b)); c >= 300 {
		e.t.Fatalf("post: %d %s", c, r)
	}
}

func (e *env) wait(machine string, st Status, why string) {
	e.t.Helper()
	var l []Message
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if l = e.s.list(machine, sid); len(l) > 0 && l[0].Status == st && l[0].Why == why {
			return
		}
	}
	e.t.Fatalf("want %s %q, have %+v", st, why, l)
}

func TestDeliverOnceInOrder(t *testing.T) {
	e := newEnv(t)
	e.dir.set(func() { e.dir.online = false })
	e.post("helium", "msg-00001", "a <b>")
	e.post("helium", "msg-00002", "b")
	e.post("helium", "msg-00001", "a <b>") // the browser did not get our answer
	e.wait("helium", Queued, "offline")
	if st, err := os.Stat(e.s.path); err != nil || st.Mode().Perm() != 0o600 {
		t.Fatal("outbox not private on disk", st, err)
	}
	e.dir.set(func() { e.dir.online = true })
	for end := time.Now().Add(5 * time.Second); e.texts() != "a <b>|b"; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatalf("delivered %q", e.texts())
		}
	}
	e.wait("helium", Sent, "")
	e.post("helium", "msg-00002", "b")
	time.Sleep(50 * time.Millisecond)
	if e.texts() != "a <b>|b" {
		t.Fatalf("delivered twice: %q", e.texts())
	}
}

// Text pasted on a permission prompt would answer it.
func TestHeldByOpenQuestion(t *testing.T) {
	e := newEnv(t)
	e.dir.set(func() { e.dir.agent.State = claudestate.Waiting })
	e.post("helium", "msg-00001", "a")
	e.wait("helium", Queued, "question")
	if e.texts() != "" {
		t.Fatal("answered the question")
	}
	if c, _ := e.do("POST", "/chat/helium/"+sid+"/messages/msg-00001", tok, `{"force":true}`); c != 204 {
		t.Fatal(c)
	}
	e.wait("helium", Sent, "")
}

// Typed on the screen tab: the user sees the question. But if it cannot
// leave now, it must not answer a later one.
func TestForceDoesNotLast(t *testing.T) {
	e := newEnv(t)
	e.dir.set(func() { e.dir.agent.State = claudestate.Waiting })
	if c, _ := e.do("POST", "/chat/helium/"+sid+"/messages", tok, `{"id":"msg-00001","text":"a","force":true}`); c != 202 {
		t.Fatal(c)
	}
	e.wait("helium", Sent, "")
	e.s.mu.Lock()
	defer e.s.mu.Unlock()
	now := time.Now()
	if why, _ := e.s.hold(&Message{Machine: "helium", SID: sid, Created: now, Forced: now.Add(-forceFor)}, now); why != "question" {
		t.Error(why)
	}
}

func TestHeldByLimit(t *testing.T) {
	e := newEnv(t)
	at := time.Now().Add(time.Hour)
	e.dir.set(func() { e.dir.agent.Limited, e.dir.agent.LimitResets = true, &at })
	e.post("helium", "msg-00001", "a")
	e.wait("helium", Queued, "limit")
	e.dir.set(func() { at = time.Now().Add(-time.Second); e.dir.agent.LimitResets = &at })
	e.wait("helium", Sent, "")
}

func TestUnsureIsNotRepeated(t *testing.T) {
	e := newEnv(t)
	e.mu.Lock()
	e.reply = 502
	e.mu.Unlock()
	e.post("helium", "msg-00001", "hello there")
	e.wait("helium", Unsure, "")
	time.Sleep(1200 * time.Millisecond)
	if e.texts() != "hello there" {
		t.Fatalf("repeated: %q", e.texts())
	}
	// It shows up in the transcript: it did arrive.
	e.s.seen("helium", sid, []claudestate.Message{{Role: "user", Text: "hello  there", Time: time.Now()}})
	e.wait("helium", Sent, "")
}

func TestRemoteLostAnswerAndRefusedConnection(t *testing.T) {
	e := newEnv(t)
	// The daemon takes the message, then the link breaks.
	peerTS := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, _, _ := w.(http.Hijacker).Hijack()
		c.Close()
	}))
	defer peerTS.Close()
	e.dir.set(func() { e.dir.addr = peerTS.Listener.Addr().String() })
	e.post("iron", "msg-00001", "a")
	e.wait("iron", Unsure, "")

	// Nobody listens: surely not delivered, stays queued, leaves later.
	dead := httptest.NewServer(nil)
	addr := dead.Listener.Addr().String()
	dead.Close()
	e.dir.set(func() { e.dir.addr = addr })
	e.do("POST", "/chat/iron/"+sid+"/messages/msg-00001", tok, "")
	e.wait("iron", Queued, "offline")
	back := httptest.NewServer(e.daemon())
	defer back.Close()
	e.dir.set(func() { e.dir.addr = back.Listener.Addr().String() })
	e.wait("iron", Sent, "")
	if e.texts() != "a" {
		t.Fatal(e.texts())
	}
}

func TestSurvivesRestart(t *testing.T) {
	e := newEnv(t)
	e.dir.set(func() { e.dir.online = false })
	e.post("helium", "msg-00001", "a")
	e.wait("helium", Queued, "offline")
	s2 := New(e.dir, e.daemon(), talk.Gate{TokenPath: e.tok})
	if l := s2.list("helium", sid); len(l) != 1 || l[0].Status != Queued || l[0].Text != "a" {
		t.Fatalf("lost: %+v", l)
	}
	os.WriteFile(e.s.path, []byte(`[{"id":"x","machine":"helium","sid":"s","status":"sending"}]`), 0o600)
	if l := New(e.dir, nil, talk.Gate{TokenPath: e.tok}).list("helium", "s"); len(l) != 1 || l[0].Status != Unsure {
		t.Fatalf("cut in the middle of a delivery: %+v", l)
	}
	os.WriteFile(e.s.path, []byte(`{broken`), 0o600)
	New(e.dir, nil, talk.Gate{TokenPath: e.tok})
	if _, err := os.Stat(e.s.path + ".bad"); err != nil {
		t.Fatal("unreadable outbox thrown away")
	}
}

func TestGoneAndExpired(t *testing.T) {
	e := newEnv(t)
	now := time.Now()
	m := &Message{Machine: "helium", SID: sid, Created: now}
	e.dir.set(func() { e.dir.found = false })
	e.s.mu.Lock()
	defer e.s.mu.Unlock()
	if why, dead := e.s.hold(m, now); why != "starting" || dead {
		t.Error("a session missing for an instant is not over", why)
	}
	if _, dead := e.s.hold(m, now.Add(goneAfter+time.Second)); !dead {
		t.Error("a closed session keeps the message forever")
	}
	if _, dead := e.s.hold(m, now.Add(expire+time.Second)); !dead {
		t.Error("an old message would still leave")
	}
}

func TestAuthAndInput(t *testing.T) {
	e := newEnv(t)
	base := "/chat/helium/" + sid
	for _, c := range []struct{ m, p string }{{"GET", "/events"}, {"POST", "/messages"}, {"POST", "/messages/msg-00001"}, {"DELETE", "/messages/msg-00001"}} {
		if code, _ := e.do(c.m, base+c.p, "wrong", `{"id":"msg-00001","text":"x"}`); code != 401 {
			t.Errorf("%s %s without the token: %d", c.m, c.p, code)
		}
	}
	for body, want := range map[string]int{`{"id":"msg-00001","text":"  "}`: 400, `{"id":"../x","text":"a"}`: 400, `nope`: 400,
		`{"id":"msg-00001","text":"` + strings.Repeat("a", maxText+1) + `"}`: 413} {
		if code, _ := e.do("POST", base+"/messages", tok, body); code != want {
			t.Errorf("%.40s: %d, want %d", body, code, want)
		}
	}
	if code, _ := e.do("POST", "/chat/lead/"+sid+"/messages", tok, `{"id":"msg-00001","text":"a"}`); code != 404 {
		t.Errorf("unknown machine: %d", code)
	}
	os.Remove(e.tok)
	if code, _ := e.do("GET", base+"/events", tok, ""); code != 404 {
		t.Errorf("feature off: %d", code)
	}
}

func TestEvents(t *testing.T) {
	e := newEnv(t)
	req, _ := http.NewRequest("GET", e.ts.URL+"/chat/helium/"+sid+"/events", nil)
	req.Header.Set(talk.Header, tok)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	lines := make(chan string, 100)
	go func() {
		sc := bufio.NewScanner(res.Body)
		for sc.Scan() {
			lines <- sc.Text()
		}
		close(lines)
	}()
	expect := func(want string) {
		t.Helper()
		end := time.After(5 * time.Second)
		for {
			select {
			case l := <-lines:
				if strings.Contains(l, want) {
					return
				}
			case <-end:
				t.Fatalf("no %q in the stream", want)
			}
		}
	}
	expect(`"ok":true`)
	expect(`"input":"tmux"`) // from a daemon that only says "tmux"
	e.post("helium", "msg-00001", "salut")
	expect(`"status":"sent"`)
}

func TestSameTextWithImages(t *testing.T) {
	sent := "look at this\n/home/u/.config/clawd-office/uploads/09e5f8f6-image.png"
	if !sameText("look at this[Image #3]", sent) || !sameText(sent, sent) {
		t.Error("an image makes the message unknown")
	}
	if sameText("look at that[Image #3]", sent) {
		t.Error("different texts are the same")
	}
}
