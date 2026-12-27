package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestMCP(t *testing.T) {
	d := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", d)
	t.Setenv("XDG_CACHE_HOME", d)
	t.Setenv("CLAUDE_CODE_SESSION_ID", "sid-1")
	os.MkdirAll(filepath.Join(d, "clawd-office"), 0o755)
	release := make(chan bool)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var q map[string]any
		json.NewDecoder(r.Body).Decode(&q)
		switch {
		case r.URL.Path == "/office/op/lire":
			<-release
			io.WriteString(w, `{"texte":"un message"}`)
		case r.URL.Path == "/office/op/dire" && q["sid"] == "sid-1" && len(q["pids"].([]any)) > 0:
			io.WriteString(w, `{"texte":"envoyé : `+q["texte"].(string)+`"}`)
		case r.URL.Path == "/office/demande" && q["sid"] == "sid-2":
			io.WriteString(w, `{"texte":"attention"}`)
		default:
			http.Error(w, "refusé", 422)
		}
	}))
	defer srv.Close()
	os.WriteFile(filepath.Join(d, "clawd-office", "agents.toml"), []byte("office = \""+srv.URL+"/\"\n"), 0o644)

	in, send := io.Pipe()
	recv, out := io.Pipe()
	end := make(chan error)
	go func() { end <- runMCP(context.Background(), in, out) }()
	lines := bufio.NewScanner(recv)
	ask := func(s string) { io.WriteString(send, s+"\n") }
	next := func(want ...string) {
		t.Helper()
		lines.Scan()
		for _, w := range want {
			if !strings.Contains(lines.Text(), w) {
				t.Errorf("no %q in %s", w, lines.Text())
			}
		}
	}
	ask(`{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}`)
	next(`"id":0`, `"protocolVersion":"2025-03-26"`, "instructions")
	ask(`{"jsonrpc":"2.0","method":"notifications/initialized"}`)
	ask(`{"jsonrpc":"2.0","id":"l","method":"tools/list"}`)
	next(`"id":"l"`, `"essaim_prendre"`, `"inputSchema"`)
	ask(`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"lire","arguments":{"attendre":30}}}`)
	ask(`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"dire","arguments":{"a":"x","texte":"yo"}}}`)
	next(`"id":3`, "envoyé : yo", `"isError":false`) // not held up by the other
	release <- true
	next(`"id":2`, "un message")
	ask(`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"annoncer","arguments":{}}}`)
	next(`"isError":true`, "refusé")
	ask(`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"rm"}}`)
	next(`"error"`)
	ask(`{"jsonrpc":"2.0","id":6,"method":"resources/list"}`)
	next(`-32601`)
	send.Close()
	select {
	case err := <-end:
		if err != nil {
			t.Error(err)
		}
	case <-time.After(3 * time.Second):
		t.Error("does not end with its session")
	}

	var b strings.Builder
	runHook(context.Background(), strings.NewReader(`{"session_id":"sid-2","prompt":"fais ça"}`), &b)
	if b.String() != "attention\n" {
		t.Error(b.String())
	}
	b.Reset()
	srv.Close()
	runHook(context.Background(), strings.NewReader(`{"session_id":"sid-2","prompt":"fais ça"}`), &b)
	if b.String() != "" {
		t.Error("the office is away, the session must not notice:", b.String())
	}
}

func TestEditSettings(t *testing.T) {
	const old = `{"model":"x","enabledPlugins":{"a@b":true},"permissions":{"allow":["Bash(ls)"]},"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"mine"}]}],"Stop":[]}}`
	same := func(a []byte, b string) bool {
		var x, y any
		json.Unmarshal(a, &x)
		json.Unmarshal([]byte(b), &y)
		p, _ := json.Marshal(x)
		q, _ := json.Marshal(y)
		return string(p) == string(q)
	}
	a, err := editSettings([]byte(old), "/x/clawd-office", false, true)
	if err != nil || !strings.Contains(string(a), "'/x/clawd-office' hook") || !strings.Contains(string(a), allowRule) || !strings.Contains(string(a), "mine") {
		t.Fatal(err, string(a))
	}
	if b, _ := editSettings(a, "/x/clawd-office", false, true); string(b) != string(a) {
		t.Error("twice:", string(b))
	}
	if b, _ := editSettings(a, "/x/clawd-office", true, false); !same(b, old) {
		t.Error("not undone:", string(b))
	}
	if b, _ := editSettings(nil, "/x/clawd-office", true, false); !same(b, "{}") {
		t.Error(string(b))
	}
	for _, bad := range []string{"{", `{"hooks":[]}`, `{"hooks":{"UserPromptSubmit":"x"}}`, `{"permissions":{"allow":"x"}}`} {
		if _, err := editSettings([]byte(bad), "/x", false, true); err == nil {
			t.Error("accepted:", bad)
		}
	}
}
