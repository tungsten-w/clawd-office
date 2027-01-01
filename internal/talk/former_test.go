package talk

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

func TestFormer(t *testing.T) {
	d := t.TempDir()
	t.Setenv("TMPDIR", filepath.Dir(d))
	work := filepath.Join(d, "work")
	put := func(path, body string) {
		must(t, os.MkdirAll(filepath.Dir(path), 0o755))
		must(t, os.WriteFile(path, []byte(body), 0o600))
	}
	must(t, os.Mkdir(work, 0o755))
	tokPath := filepath.Join(d, "talk.token")
	put(tokPath, tok)
	lines := func(cwd, entry string) string {
		return strings.ReplaceAll(strings.ReplaceAll(`{"type":"user","timestamp":"2026-12-01T10:00:00Z","cwd":"CWD","entrypoint":"ENTRY","message":{"content":"<command-name>/clear</command-name>"}}
{"type":"user","timestamp":"2026-12-01T10:00:01Z","cwd":"CWD","entrypoint":"ENTRY","message":{"content":"Paint the door"}}
{"type":"assistant","timestamp":"2026-12-01T10:00:02Z","message":{"model":"claude-opus-5-6","content":[{"type":"tool_use","id":"1","name":"Edit","input":{"file_path":"CWD/door.go","old_string":"a","new_string":"b"}},{"type":"tool_use","id":"2","name":"Bash","input":{"command":"ls"}}]}}
{"type":"assistant","timestamp":"2026-12-01T10:05:00Z","message":{"model":"claude-opus-5-6","content":[{"type":"text","text":"The door is red."}]}}
{"type":"ai-title","aiTitle":"Red door"}
`, "CWD", cwd), "ENTRY", entry)
	}
	const mine, bot, member, live = "aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002", "aaaaaaaa-0000-4000-8000-000000000003", "aaaaaaaa-0000-4000-8000-000000000004"
	const thread = "01a2be6c-a1c3-7f00-8c23-38f0605a98c3"
	put(filepath.Join(d, "projects/w", mine+".jsonl"), lines(work, "cli"))
	put(filepath.Join(d, "projects/w", bot+".jsonl"), lines(work, "sdk-cli"))
	put(filepath.Join(d, "projects/w", member+".jsonl"), lines(filepath.Join(d, "gone"), "sdk-cli"))
	put(filepath.Join(d, "projects/w", live+".jsonl"), lines(work, "cli"))
	put(filepath.Join(d, "codex/sessions/2026/12/01/rollout-2026-12-01T10-00-00-"+thread+".jsonl"), `{"type":"session_meta","payload":{"id":"`+thread+`","cwd":"`+work+`","originator":"codex_exec","source":"exec","thread_source":"essaim"}}
{"type":"response_item","timestamp":"2026-12-01T10:00:01Z","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Your turn"}]}}
{"type":"response_item","timestamp":"2026-12-01T10:00:02Z","payload":{"type":"custom_tool_call","call_id":"1","name":"exec","input":"patch(\"*** Begin Patch\\n*** Update File: roof.go\\n@@\")"}}
`)
	sleeper := exec.Command("sleep", "60")
	must(t, sleeper.Start())
	gone := make(chan struct{})
	go func() { sleeper.Wait(); close(gone) }()
	defer func() { sleeper.Process.Kill(); <-gone }()
	put(filepath.Join(d, "sessions", strconv.Itoa(sleeper.Process.Pid)+".json"), `{"pid":`+strconv.Itoa(sleeper.Process.Pid)+`,"sessionId":"`+live+`","cwd":"`+work+`"}`)

	s := &Service{Opts: claudestate.Options{ClaudeDir: d, CodexDir: filepath.Join(d, "codex"), OpenCodeDir: "-", SeatsDir: filepath.Join(d, "seats")}, TokenPath: tokPath, SocketDir: d}
	put(filepath.Join(d, "seats", mine+".thread"), thread+" sum\n")
	was := time.Now().Add(-time.Hour)
	s.Dismissed = func() []Dismissed {
		return []Dismissed{{SessionID: member, Name: "Hugo", Swarm: "villa", Fired: was}, {SessionID: "codex-" + thread, Name: "Maya", Swarm: "villa", Fired: was.Add(-time.Hour)}}
	}
	// A program that keeps its arguments, and stays.
	fake := filepath.Join(d, "fake")
	put(fake, "#!/bin/sh\nfor a; do echo \"$a\"; done > "+d+"/args\nexec sleep 60\n")
	must(t, os.Chmod(fake, 0o755))
	s.bins.Store("claude", fake)
	s.bins.Store("codex", fake)
	mux := http.NewServeMux()
	s.Register(mux)
	ts := httptest.NewServer(mux)
	defer ts.Close()

	list := func() (out []Former) {
		t.Helper()
		res, body := do(t, ts, "GET", "/talk/former", tok, "")
		if res.StatusCode != 200 || json.Unmarshal([]byte(body), &out) != nil {
			t.Fatal(res.StatusCode, body)
		}
		return out
	}
	ids := func(l []Former) (out []string) {
		for _, f := range l {
			out = append(out, f.SessionID)
		}
		return out
	}
	if res, _ := do(t, ts, "GET", "/talk/former", "", ""); res.StatusCode != 401 {
		t.Fatal("open to all")
	}
	// The test folder is a temporary one: what left by itself there is hidden.
	l := list()
	if !slices.Equal(ids(l), []string{member, "codex-" + thread}) || l[0].Name != "Hugo" || l[0].Why == "" || l[1].Why != "" || !l[1].Asks {
		t.Fatalf("%+v", l)
	}
	// Driven only by a command, or never used.
	const cmd, unused = "aaaaaaaa-0000-4000-8000-000000000005", "aaaaaaaa-0000-4000-8000-000000000006"
	slash := `{"type":"user","cwd":"` + work + `","entrypoint":"cli","message":{"content":"<command-name>/stats</command-name>"}}` + "\n"
	put(filepath.Join(d, "projects/w", cmd+".jsonl"), slash+`{"type":"assistant","message":{"content":[{"type":"text","text":"Done."}]}}`+"\n")
	put(filepath.Join(d, "projects/w", unused+".jsonl"), slash)
	if p, ok := claudestate.FindPast(s.Opts, cmd); !ok || !p.Own || p.Title != "/stats" {
		t.Errorf("%+v", p)
	}
	if _, ok := claudestate.FindPast(s.Opts, unused); ok {
		t.Error("nothing to come back to")
	}
	if res, body := do(t, ts, "POST", "/talk/"+live+"/fire", tok, ""); res.StatusCode != 204 {
		t.Fatal(res.StatusCode, body)
	}
	if l = list(); len(l) != 3 || l[0].SessionID != live || l[0].Fired == nil || l[0].Title != "Red door" || l[0].Model != "claude-opus-5-6" {
		t.Fatalf("%+v", l)
	}

	var h struct{ Work claudestate.Work }
	_, body := do(t, ts, "GET", "/talk/former/"+live+"/history", tok, "")
	must(t, json.Unmarshal([]byte(body), &h))
	if w := h.Work; w.Asked != 1 || w.Requests[0].Text != "Paint the door" || w.Commands != 1 || w.Tools != 2 || w.Changed != 1 || w.Files[0].Path != "door.go" || w.Answer != "The door is red." || len(w.Messages) != 5 {
		t.Errorf("%+v", w)
	}
	_, body = do(t, ts, "GET", "/talk/former/codex-"+thread+"/history", tok, "")
	must(t, json.Unmarshal([]byte(body), &h))
	if w := h.Work; w.Changed != 1 || w.Files[0].Path != "roof.go" {
		t.Errorf("%+v", w)
	}

	for path, c := range map[string]struct {
		body string
		code int
	}{member: {`{}`, 409}, "codex-" + thread: {`{}`, 400}, SeatPrefix + mine: {`{}`, 400}, SeatPrefix + bot: {`{}`, 404}, "aaaaaaaa-0000-4000-8000-00000000000f": {`{}`, 404}, "x": {`{}`, 400}} {
		if res, b := do(t, ts, "POST", "/talk/former/"+path+"/rehire", tok, c.body); res.StatusCode != c.code {
			t.Error(path, res.StatusCode, b)
		}
	}

	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("no tmux")
	}
	sock := filepath.Join(d, "default")
	must(t, exec.Command("tmux", "-S", sock, "-f", "/dev/null", "new-session", "-d", "-s", "keep", "sleep", "60").Run())
	defer exec.Command("tmux", "-S", sock, "kill-server").Run()
	args := func() string {
		for range 100 {
			if b, err := os.ReadFile(filepath.Join(d, "args")); err == nil && len(b) > 0 {
				os.Remove(filepath.Join(d, "args"))
				return string(b)
			}
			time.Sleep(50 * time.Millisecond)
		}
		return ""
	}
	if res, b := do(t, ts, "POST", "/talk/former/"+live+"/rehire", tok, `{"prompt":"Now 'the' window"}`); res.StatusCode != 200 || !strings.Contains(b, live) {
		t.Fatal(res.StatusCode, b)
	}
	if a := args(); a != "--resume\n"+live+"\n--\nNow 'the' window\n" {
		t.Errorf("%q", a)
	}
	if res, b := do(t, ts, "POST", "/talk/former/"+live+"/rehire", tok, `{}`); res.StatusCode != 409 {
		t.Error("twice:", res.StatusCode, b)
	}
	if res, b := do(t, ts, "POST", "/talk/former/codex-"+thread+"/rehire", tok, `{"prompt":"go"}`); res.StatusCode != 200 || !strings.Contains(b, `"session_id":""`) {
		t.Fatal(res.StatusCode, b)
	}
	if a := args(); a != "--no-daemon\nfork\n"+thread+"\n--\ngo\n" {
		t.Errorf("%q", a)
	}
}

func TestResumeLocalModels(t *testing.T) {
	for _, agent := range []string{"qwen4", "unsensored"} {
		before, cmd := resume(claudestate.Past{Agent: agent, SessionID: "ses_1", Cwd: "/w"}, "/bin/"+agent, "go on", false)
		if want := []string{"/bin/" + agent, "--session", "ses_1", "--prompt=go on"}; before != nil || !slices.Equal(cmd, want) {
			t.Errorf("%s: %v %q", agent, before, cmd)
		}
	}
}
