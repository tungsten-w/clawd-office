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
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/office"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

func TestMCP(t *testing.T) {
	d := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", d)
	t.Setenv("XDG_CACHE_HOME", d)
	t.Setenv("CLAUDE_CODE_SESSION_ID", "sid-1")
	t.Setenv("CLAWD_OFFICE_URL", "") // set in a member of a swarm: never call the real server
	t.Setenv("CLAWD_OFFICE_SID", "")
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
	next(`"id":0`, `"protocolVersion":"2025-03-26"`, "instructions", "Prioritize OpenCode in swarms", "delegate these to OpenCode helpers by default", "prefer OpenCode", "opencode run --model", "join mid-swarm", "essaim_rejoindre", "never delegate your vote")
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

// Every tool described here exists in the office, and its arguments are ones
// the office reads: a misspelt one would be ignored without a word.
func TestToolsMatchTheOffice(t *testing.T) {
	tags := func(v any) (out []string) {
		for f := range reflect.TypeOf(v).Fields() {
			name, _, _ := strings.Cut(f.Tag.Get("json"), ",")
			out = append(out, name)
		}
		return
	}
	check := func(tool string, s schema, fields []string) {
		props := s["properties"].(schema)
		for k := range props {
			if !slices.Contains(fields, k) {
				t.Errorf("%s: the office does not read %q", tool, k)
			}
		}
		need, _ := s["required"].([]string)
		for _, k := range need {
			if props[k] == nil {
				t.Errorf("%s: %q is required and not described", tool, k)
			}
		}
	}
	tok := filepath.Join(t.TempDir(), "talk.token")
	os.WriteFile(tok, []byte("0123456789abcdef0123"), 0o600)
	view := func() mesh.View {
		m := mesh.Machine{Name: "m", Online: true, Agents: make([]mesh.Agent, 1)}
		m.Agents[0].SessionID, m.Agents[0].Name = "s", "ada"
		return mesh.View{Machines: []mesh.Machine{m}}
	}
	mux := http.NewServeMux()
	office.New(view, nil, "").Register(mux, talk.Gate{TokenPath: tok})
	seen := map[string]bool{}
	for _, x := range tools {
		name, in := x["name"].(string), x["inputSchema"].(schema)
		seen[name] = true
		check(name, in, tags(office.Request{}))
		if p, ok := in["properties"].(schema)["bilan"].(schema); ok {
			check(name+" bilan", p["items"].(schema), tags(office.Check{}))
		}
		r := httptest.NewRequest("POST", "/office/op/"+name, strings.NewReader(`{"machine":"m","sid":"s"}`))
		r.Header.Set(talk.Header, "0123456789abcdef0123")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, r)
		if rec.Code != 200 && rec.Code != 422 {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body)
		}
	}
	for _, name := range []string{"essaim_cadrer", "essaim_piste", "essaim_objecter", "essaim_repondre"} {
		if !seen[name] {
			t.Error("not described:", name)
		}
	}
}
