package claudestate

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestOpenCodeSession(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, p, ok := r.BasicAuth()
		if !ok || u != "opencode" || p != "pw" {
			http.Error(w, "auth", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/info":
			w.Write([]byte(`{"version":"2.3.0"}`))
		case "/api/session/active":
			w.Write([]byte(`{"data":{"ses_abc":{"type":"running"}}}`))
		case "/api/session/ses_abc":
			w.Write([]byte(`{"data":{"title":"T","model":{"id":"deepseek-v4.1-flash-free","providerID":"opencode"},"location":{"directory":"/home/u/proj"},"time":{"idle":1000,"busy":5000}}}`))
		case "/api/session/ses_abc/message":
			var msgs []map[string]any
			msgs = append(msgs, map[string]any{
				"id": "m2", "type": "assistant", "time": map[string]any{"created": 6000}, "error": map[string]any{"message": "Free usage limit reached."},
				"model": map[string]any{"id": "deepseek"},
				"content": []any{
					map[string]any{"type": "tool", "id": "c1", "name": "edit", "time": map[string]any{"created": 5500}, "state": map[string]any{"status": "running", "input": map[string]any{"path": "/home/u/proj/a.go"}}},
				},
			})
			msgs = append(msgs, map[string]any{"id": "m1", "type": "user", "time": map[string]any{"created": 4000}, "text": "hello"})
			json.NewEncoder(w).Encode(map[string]any{"data": msgs})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	d := t.TempDir()
	stateDir := filepath.Join(d, "opencode")
	os.MkdirAll(stateDir, 0o755)
	os.WriteFile(filepath.Join(stateDir, "service.json"), []byte(`{"url":"`+srv.URL+`","password":"pw","version":"2.3.0"}`), 0o600)
	proc := filepath.Join(d, "proc")
	dir := filepath.Join(proc, "4242")
	os.MkdirAll(dir, 0o755)
	os.WriteFile(filepath.Join(dir, "cmdline"), []byte("opencode\x00-s\x00ses_abc\x00"), 0o644)
	fields := make([]string, 50)
	for i := range fields {
		fields[i] = "0"
	}
	fields[4] = "34816" // tty_nr
	os.WriteFile(filepath.Join(dir, "stat"), []byte("4242 (opencode) "+strings.Join(fields, " ")), 0o644)
	// a helper process that must be ignored
	h := filepath.Join(proc, "4243")
	os.MkdirAll(h, 0o755)
	os.WriteFile(filepath.Join(h, "cmdline"), []byte("opencode\x00serve\x00--service\x00"), 0o644)
	os.WriteFile(filepath.Join(h, "stat"), []byte("4243 (opencode) "+strings.Join(fields, " ")), 0o644)

	now := time.UnixMilli(6000)
	opts := Options{ClaudeDir: filepath.Join(d, "claude"), OpenCodeDir: stateDir, ProcDir: proc}
	snap, err := Scan(opts, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Agents) != 1 {
		t.Fatalf("agents: %+v", snap.Agents)
	}
	a := snap.Agents[0]
	if a.Provider != "opencode" || a.State != Working || a.Tool != "Edit" || a.File != "/home/u/proj/a.go" || a.Version != "2.3.0" || a.Project != "proj" {
		t.Fatalf("agent: %+v", a)
	}
	if a.Look() != "deepseek" {
		t.Fatalf("an OpenCode session on DeepSeek is drawn as %q", a.Look())
	}
	sess, ok := FindSession(opts, "ses_abc")
	if !ok || sess.Provider != "opencode" || sess.PID != 4242 {
		t.Fatalf("session: %+v %v", sess, ok)
	}
	ms := OpenCodeConversation(opts, "ses_abc", 10)
	if len(ms) != 3 || ms[0].Role != "user" || ms[1].Role != "tool" || ms[1].Tool != "Edit" || !ms[2].Error || ms[2].Text != "Free usage limit reached." {
		t.Fatalf("messages: %+v", ms)
	}
	// The API no longer answers: same character, same place.
	srv.Close()
	snap, err = Scan(opts, now)
	if err != nil || len(snap.Agents) != 1 || snap.Agents[0].Look() != "deepseek" || snap.Agents[0].Cwd != "/home/u/proj" {
		t.Fatalf("API down: %+v %v", snap.Agents, err)
	}
}

// Each model of OpenCode Go has its own character; an unknown one is not named.
func TestOpenCodeGoLook(t *testing.T) {
	for model, look := range map[string]string{"opencode-go/kimi-k3": "kimi-k3", "opencode/hy4-flash-free": "hy4-flash", "opencode-go/deepseek-v4-pro": "deepseek", "acme/secret-model": "opencode"} {
		if got := (Agent{Provider: "opencode", Brain: brainOf(model)}).Look(); got != look {
			t.Errorf("%s is drawn as %q, want %q", model, got, look)
		}
	}
}

// A one-shot run called by another agent shows as its model while it lasts.
func TestOpenCodeRun(t *testing.T) {
	d := t.TempDir()
	proc := func(pid string, args ...string) {
		p := filepath.Join(d, "proc", pid)
		os.MkdirAll(p, 0o755)
		os.WriteFile(filepath.Join(p, "cmdline"), []byte(strings.Join(args, "\x00")+"\x00"), 0o644)
		os.WriteFile(filepath.Join(p, "stat"), []byte(pid+" (opencode) S 1 1 1 0 "+strings.Repeat("0 ", 14)+"777 0"), 0o644)
	}
	proc("10", "/x/opencode", "run", "--model", "opencode/hy4-flash-free", "Say ok")
	proc("11", "opencode", "run", "-m=acme/secret", "hi")
	proc("12", "opencode", "run", "--model", "opencode/hy4-flash-free", "--agent", "member", "--session", "ses_abc")
	proc("13", "bash", "-c", "opencode run")
	opts := Options{ClaudeDir: filepath.Join(d, "claude"), CodexDir: "-", OpenCodeDir: filepath.Join(d, "oc"), ProcDir: filepath.Join(d, "proc")}
	at := time.Unix(1000, 0)
	snap, err := Scan(opts, at)
	if err != nil || len(snap.Agents) != 2 {
		t.Fatal(err, snap.Agents)
	}
	for _, a := range snap.Agents {
		if want := map[int]string{10: "hy4-flash", 11: "opencode"}[a.PID]; a.Look() != want || a.State != Working || strings.Contains(a.Name, "acme") {
			t.Errorf("%+v", a)
		}
	}
	if s, ok := FindSession(opts, "run-10-777"); !ok || !s.NoTerminal {
		t.Error(s, ok)
	}
	if again, _ := Scan(opts, at.Add(time.Minute)); !again.Agents[0].Since.Equal(snap.Agents[0].Since) {
		t.Error("since moves")
	}
}

// A past session on a local model goes back to the program that wakes it up.
func TestOpenCodePastLocal(t *testing.T) {
	for model, want := range map[[2]string]string{
		{"local", "qwen4-35b-a3b"}:          "qwen4",
		{"local", "gemma3-12b-abliterated"}: "unsensored",
		{"local", "other"}:                  "opencode",
		{"opencode", "qwen4-35b-a3b"}:       "opencode",
	} {
		var i openCodePastInfo
		i.Model.ProviderID, i.Model.ID = model[0], model[1]
		if got := i.past().Agent; got != want {
			t.Errorf("%v: %q, want %q", model, got, want)
		}
	}
}
