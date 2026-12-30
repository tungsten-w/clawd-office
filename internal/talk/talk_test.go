package talk

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

const sid = "0f1e2d3c-aaaa-bbbb-cccc-1234567890ab"

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

// setup builds a fake ~/.claude and /proc with one live session in tmux pane
// %7, a fake tmux that logs its arguments, and returns the test server.
func setup(t *testing.T, token string) (*httptest.Server, string) {
	d := t.TempDir()
	claude, proc := filepath.Join(d, "claude"), filepath.Join(d, "proc")
	must(t, os.MkdirAll(filepath.Join(claude, "sessions"), 0o755))
	must(t, os.WriteFile(filepath.Join(claude, "sessions", "77.json"),
		[]byte(fmt.Sprintf(`{"pid":77,"sessionId":%q,"cwd":"/w/app","procStart":"4242","status":"idle"}`, sid)), 0o644))
	pd := filepath.Join(proc, "77")
	must(t, os.MkdirAll(pd, 0o755))
	fields := make([]string, 50)
	for i := range fields {
		fields[i] = "0"
	}
	fields[19] = "4242"
	fields[1] = "76" // ppid: the pane's shell
	must(t, os.WriteFile(filepath.Join(pd, "stat"), []byte("77 (claude) "+strings.Join(fields, " ")), 0o644))
	must(t, os.MkdirAll(filepath.Join(proc, "76"), 0o755))
	must(t, os.WriteFile(filepath.Join(proc, "76", "stat"), []byte("76 (bash) S 1 0"), 0o644))
	// Two tmux servers: a stale socket and the real one; plus a plain file.
	sockDir := filepath.Join(d, "tmux-1000")
	must(t, os.MkdirAll(sockDir, 0o700))
	for _, n := range []string{"default", "stale"} {
		l, err := net.Listen("unix", filepath.Join(sockDir, n))
		must(t, err)
		t.Cleanup(func() { l.Close() })
	}
	must(t, os.WriteFile(filepath.Join(sockDir, "notes.txt"), nil, 0o600))
	proj := filepath.Join(claude, "projects", "-w-app")
	must(t, os.MkdirAll(proj, 0o755))
	tr := strings.Join([]string{
		`{"type":"user","timestamp":"2026-11-25T10:00:00Z","message":{"content":"<system-reminder>hidden</system-reminder>"}}`,
		`{"type":"user","timestamp":"2026-11-25T10:00:01Z","message":{"content":"fix the login bug"}}`,
		`{"type":"assistant","timestamp":"2026-11-25T10:00:02Z","message":{"content":[{"type":"thinking","thinking":"secret thoughts"},{"type":"text","text":"On it."},{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"go test ./..."}}]}}`,
		`{"type":"user","timestamp":"2026-11-25T10:00:03Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":"FAIL"}]}}`,
		`{"type":"user","isSidechain":true,"timestamp":"2026-11-25T10:00:04Z","message":{"content":"subagent prompt"}}`,
	}, "\n") + "\n"
	must(t, os.WriteFile(filepath.Join(proj, sid+".jsonl"), []byte(tr), 0o644))

	log := filepath.Join(d, "tmux.log")
	fake := filepath.Join(d, "tmux")
	must(t, os.WriteFile(fake, []byte("#!/bin/sh\necho \"$@\" >> "+log+"\nif [ \"$3\" = load-buffer ]; then cat >> "+log+"; echo >> "+log+"; fi\nif [ \"$3\" = capture-pane ]; then printf '> hello\\n'; fi\ncase \"$2\" in */stale) exit 1;; esac\nif [ \"$3\" = list-panes ]; then printf '%%3 999\\n%%7 76\\n'; fi\n"), 0o755))

	tokPath := filepath.Join(d, "talk.token")
	if token != "" {
		must(t, os.WriteFile(tokPath, []byte(token+"\n"), 0o600))
	}
	s := &Service{Opts: claudestate.Options{ClaudeDir: claude, CodexDir: filepath.Join(d, "codex"), ProcDir: proc}, TokenPath: tokPath, Tmux: fake, SocketDir: sockDir}
	mux := http.NewServeMux()
	s.Register(mux)
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)
	return ts, log
}

func do(t *testing.T, ts *httptest.Server, method, path, token, body string) (*http.Response, string) {
	t.Helper()
	req, _ := http.NewRequest(method, ts.URL+path, strings.NewReader(body))
	if token != "" {
		req.Header.Set(Header, token)
	}
	res, err := http.DefaultClient.Do(req)
	must(t, err)
	defer res.Body.Close()
	var b strings.Builder
	buf := make([]byte, 4096)
	for {
		n, err := res.Body.Read(buf)
		b.Write(buf[:n])
		if err != nil {
			break
		}
	}
	return res, b.String()
}

const tok = "0123456789abcdef0123"

func TestOffWithoutToken(t *testing.T) {
	ts, _ := setup(t, "")
	if res, _ := do(t, ts, "GET", "/talk/"+sid+"/conversation", "anything-long-enough", ""); res.StatusCode != 404 {
		t.Fatalf("no token file: got %d, want 404", res.StatusCode)
	}
}

func TestBadToken(t *testing.T) {
	ts, log := setup(t, tok)
	for _, c := range []struct{ m, p, body string }{
		{"GET", "/talk/check", ""}, {"GET", "/talk/" + sid + "/conversation", ""},
		{"GET", "/talk/" + sid + "/screen", ""}, {"POST", "/talk/" + sid + "/send", `{"text":"rm -rf /"}`},
	} {
		for _, bad := range []string{"", "wrong-token-wrong-token"} {
			if res, _ := do(t, ts, c.m, c.p, bad, c.body); res.StatusCode != 401 {
				t.Errorf("%s %s token %q: got %d, want 401", c.m, c.p, bad, res.StatusCode)
			}
		}
	}
	if _, err := os.Stat(log); err == nil {
		t.Error("tmux ran without a valid token")
	}
}

func TestConversation(t *testing.T) {
	ts, _ := setup(t, tok)
	res, body := do(t, ts, "GET", "/talk/"+sid+"/conversation", tok, "")
	if res.StatusCode != 200 {
		t.Fatalf("got %d %s", res.StatusCode, body)
	}
	var rep struct {
		Messages []claudestate.Message
		Tmux     bool
	}
	must(t, json.Unmarshal([]byte(body), &rep))
	if !rep.Tmux {
		t.Error("tmux pane not found")
	}
	var got []string
	for _, m := range rep.Messages {
		got = append(got, m.Role+":"+m.Tool+":"+m.Text+fmt.Sprint(m.Error))
	}
	want := "user::fix the login bugfalse|assistant::On it.false|tool:Bash:go test ./...false|result::FAILtrue"
	if strings.Join(got, "|") != want {
		t.Errorf("got  %s\nwant %s", strings.Join(got, "|"), want)
	}
	for _, leak := range []string{"secret thoughts", "hidden", "subagent prompt", "sk-secret"} {
		if strings.Contains(body, leak) {
			t.Errorf("leaked %q", leak)
		}
	}
	if res, _ := do(t, ts, "GET", "/talk/ffffffff-0000-0000-0000-000000000000/conversation", tok, ""); res.StatusCode != 404 {
		t.Errorf("unknown session: %d", res.StatusCode)
	}
	if res, _ := do(t, ts, "GET", "/talk/..%2F..%2Fetc/conversation", tok, ""); res.StatusCode != 400 && res.StatusCode != 404 {
		t.Errorf("bad sid: %d", res.StatusCode)
	}
}

func TestScreenAndSend(t *testing.T) {
	ts, log := setup(t, tok)
	res, body := do(t, ts, "GET", "/talk/"+sid+"/screen", tok, "")
	if res.StatusCode != 200 || !strings.Contains(body, `\u003e hello`) {
		t.Fatalf("screen: %d %s", res.StatusCode, body)
	}
	if res, b := do(t, ts, "POST", "/talk/"+sid+"/send", tok, `{"text":"salut\nça va ?\u001b[201~ evil"}`); res.StatusCode != 204 {
		t.Fatalf("send text: %d %s", res.StatusCode, b)
	}
	if res, b := do(t, ts, "POST", "/talk/"+sid+"/send", tok, `{"key":"Escape"}`); res.StatusCode != 204 {
		t.Fatalf("send key: %d %s", res.StatusCode, b)
	}
	if res, _ := do(t, ts, "POST", "/talk/"+sid+"/send", tok, `{"key":"C-c"}`); res.StatusCode != 400 {
		t.Errorf("C-c allowed: %d", res.StatusCode)
	}
	all, err := os.ReadFile(log)
	must(t, err)
	var kept []string
	for _, l := range strings.SplitAfter(string(all), "\n") {
		if !strings.Contains(l, " list-panes ") {
			kept = append(kept, l)
		}
	}
	raw := strings.Join(kept, "")
	sock := filepath.Join(filepath.Dir(log), "tmux-1000", "default")
	want := "-S " + sock + " capture-pane -p -J -t %7\n" +
		"-S " + sock + " load-buffer -b clawd-office-7 -\nsalut\nça va ?[201~ evil\n" +
		"-S " + sock + " paste-buffer -p -d -b clawd-office-7 -t %7\n" +
		"-S " + sock + " send-keys -t %7 Enter\n" +
		"-S " + sock + " send-keys -t %7 Escape\n"
	if raw != want {
		t.Errorf("tmux calls:\n%s\nwant:\n%s", raw, want)
	}
}

func TestNewToken(t *testing.T) {
	p := filepath.Join(t.TempDir(), "x", "talk.token")
	a, err := NewToken(p)
	must(t, err)
	b, err := NewToken(p)
	must(t, err)
	if a != b || len(a) < 32 {
		t.Errorf("token not kept: %q %q", a, b)
	}
	if st, _ := os.Stat(p); st.Mode().Perm() != 0o600 {
		t.Errorf("mode %v", st.Mode().Perm())
	}
	if _, err := SetToken(p, "short"); err == nil {
		t.Error("short token accepted")
	}
}

func TestCodexTalk(t *testing.T) {
	ts, log := setup(t, tok)
	root := filepath.Dir(log)
	pd := filepath.Join(root, "proc", "77")
	sessions := filepath.Join(root, "codex", "sessions")
	must(t, os.MkdirAll(sessions, 0700))
	must(t, os.MkdirAll(filepath.Join(pd, "fd"), 0700))
	must(t, os.WriteFile(filepath.Join(pd, "comm"), []byte("codex\n"), 0600))
	open := func(id, fd string) {
		path := filepath.Join(sessions, "rollout-2026-12-14T12-00-00-"+id+".jsonl")
		data := `{"type":"session_meta","payload":{"id":"` + id + `","source":"cli","cwd":"/work/api"}}
{"type":"response_item","payload":{"type":"reasoning","text":"hidden"}}
{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"salut"}]}}`
		must(t, os.WriteFile(path, []byte(data), 0600))
		must(t, os.Symlink(path, filepath.Join(pd, "fd", fd)))
	}
	open(sid, "9")
	base := "/talk/codex-" + sid + "/"
	if res, _ := do(t, ts, "GET", base+"conversation", "", ""); res.StatusCode != 401 {
		t.Fatal(res.Status)
	}
	res, body := do(t, ts, "GET", base+"conversation", tok, "")
	if res.StatusCode != 200 || !strings.Contains(body, "salut") || strings.Contains(body, "hidden") {
		t.Fatal(res.Status, body)
	}
	if res, _ := do(t, ts, "POST", base+"send", tok, `{"text":"bonjour"}`); res.StatusCode >= 300 {
		t.Fatal(res.Status)
	}
	data, err := os.ReadFile(log)
	must(t, err)
	if !strings.Contains(string(data), "bonjour") || !strings.Contains(string(data), "send-keys -t %7 Enter") {
		t.Fatal(string(data))
	}
	// A recording: its terminal takes no sound, a tool will.
	res, body = do(t, ts, "POST", base+"upload?name=voice.webm", tok, "sound")
	var up struct{ Path string }
	if res.StatusCode != 200 || json.Unmarshal([]byte(body), &up) != nil {
		t.Fatal(res.Status, body)
	}
	for text, want := range map[string]string{"look\n" + up.Path: "look\n" + claudestate.VoiceAsk + up.Path, up.Path: claudestate.VoiceAsk + up.Path} {
		must(t, os.WriteFile(log, nil, 0600))
		msg, _ := json.Marshal(map[string]string{"text": text})
		if res, _ := do(t, ts, "POST", base+"send", tok, string(msg)); res.StatusCode != 204 {
			t.Fatal(res.Status)
		}
		if data, _ := os.ReadFile(log); !strings.Contains(string(data), want) {
			t.Fatalf("%s\nwant %s", data, want)
		}
	}
	if _, body = do(t, ts, "GET", base+"conversation", tok, ""); !strings.Contains(body, `"audio":"yes"`) {
		t.Fatal(body)
	}
	open("11111111-2222-3333-4444-555555555555", "10")
	if res, _ := do(t, ts, "POST", base+"send", tok, `{"text":"wrong pane"}`); res.StatusCode != 409 {
		t.Fatal(res.Status)
	}
}
