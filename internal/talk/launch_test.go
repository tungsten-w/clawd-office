package talk

import (
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

func TestTrustAsked(t *testing.T) {
	const q = "Trust this folder?\n\n /x\n\n %s No, exit\n %s Yes, I trust this folder\n\n enter to confirm · esc to cancel"
	for _, c := range []struct {
		screen     string
		asked, yes bool
	}{
		{strings.Replace(strings.Replace(q, "%s", "❯", 1), "%s", " ", 1), true, false},
		{strings.Replace(strings.Replace(q, "%s", " ", 1), "%s", "❯", 1), true, true},
		{"❯ Yes, I trust this folder", false, false},
		{"❯ do you trust me? enter to confirm", false, false},
		{"Trust this folder?\n› 1. Trust and continue\n  2. Quit\n enter select", true, true},
		{"", false, false},
	} {
		if a, y := trustAsked(c.screen); a != c.asked || y != c.yes {
			t.Errorf("%q: %v %v", c.screen, a, y)
		}
	}
}

// With a real tmux and a program that asks like Claude Code.
func TestTrustForReal(t *testing.T) {
	for _, bin := range []string{"tmux", "bash"} {
		if _, err := exec.LookPath(bin); err != nil {
			t.Skip("no " + bin)
		}
	}
	d := t.TempDir()
	sock, tok := filepath.Join(d, "s"), filepath.Join(d, "token")
	write(t, tok, "0123456789abcdef")
	write(t, d+"/ask.sh", `sel=0
while :; do
  clear; a=" "; b=" "; [ $sel = 0 ] && a="❯" || b="❯"
  printf 'Trust this folder?\n\n%s No, exit\n%s Yes, I trust this folder\n\nenter to confirm\n' "$a" "$b"
  IFS= read -rsn1 k
  if [ -z "$k" ]; then clear; echo "answer $sel"; exec sleep 60; fi
  [ "$k" = $'\e' ] && { read -rsn2 k; [ "$k" = "[B" -o "$k" = "OB" ] && sel=1; }
done`)
	tm := func(args ...string) (string, error) {
		out, err := exec.Command("tmux", append([]string{"-S", sock, "-f", "/dev/null"}, args...)...).CombinedOutput()
		return string(out), err
	}
	defer tm("kill-server")
	for _, n := range []string{"claude-aaaa", "claude-bbbb", "other"} {
		if out, err := tm("new-session", "-d", "-s", n, "-x", "80", "-y", "20", "-c", d, "env", "LC_ALL=C.UTF-8", "bash", d+"/ask.sh"); err != nil {
			t.Skip("tmux:", out)
		}
	}
	mux := http.NewServeMux()
	(&Service{Opts: claudestate.Options{ClaudeDir: d}, TokenPath: tok, SocketDir: d}).Register(mux)
	do := func(m, name, body string) (int, string) {
		r := httptest.NewRequest(m, "/talk/new/"+name+"/start", strings.NewReader(body))
		r.Header.Set(Header, "0123456789abcdef")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w.Code, w.Body.String()
	}
	until := func(name, want string) {
		t.Helper()
		var got string
		for range 50 {
			if _, got = do("GET", name, ""); strings.Contains(got, want) {
				return
			}
			time.Sleep(100 * time.Millisecond)
		}
		t.Fatalf("%s: no %s in %s", name, want, got)
	}
	until("claude-aaaa", `"state":"trust"`)
	until("claude-bbbb", `"state":"trust"`)
	if c, _ := do("POST", "other", `{"trust":true}`); c != 400 {
		t.Error("a session that is not ours:", c)
	}
	if c, _ := do("POST", "claude-aaaa", `{}`); c != 400 {
		t.Error("no answer:", c)
	}
	if c, b := do("POST", "claude-aaaa", `{"trust":true}`); c != 204 {
		t.Fatal("trust:", c, b)
	}
	until("claude-aaaa", "answer 1")
	if c, _ := do("POST", "claude-aaaa", `{"trust":false}`); c != 409 {
		t.Error("closed after the question:", c)
	}
	if c, b := do("POST", "claude-bbbb", `{"trust":false}`); c != 204 {
		t.Fatal("close:", c, b)
	}
	until("claude-bbbb", `"state":"gone"`)

	// Registered by Claude Code: never touched, whatever its screen says.
	tm("new-session", "-d", "-s", "claude-cccc", "-x", "80", "-y", "20", "env", "LC_ALL=C.UTF-8", "bash", d+"/ask.sh")
	until("claude-cccc", `"state":"trust"`)
	pid, _ := tm("list-panes", "-t", "claude-cccc", "-F", "#{pane_pid}")
	os.MkdirAll(d+"/sessions", 0o755)
	pid = strings.TrimSpace(pid)
	write(t, d+"/sessions/"+pid+".json", `{"pid":`+pid+`,"sessionId":"cccccccc-1"}`)
	until("claude-cccc", `"state":"ready"`)
	for _, b := range []string{`{"trust":false}`, `{"stop":true}`, `{"key":"Down"}`} {
		if c, _ := do("POST", "claude-cccc", b); c != 409 {
			t.Error("touched a real session:", b, c)
		}
	}
	if c, _ := do("POST", "claude-cccc", `{"trust":false}`); c != 409 {
		t.Error("closed a real session:", c)
	}
}

// Starts programs for real, in a tmux of its own, through a user's shell.
func TestLaunchForReal(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("no tmux")
	}
	d := t.TempDir()
	tok, home := filepath.Join(d, "token"), filepath.Join(d, "home dir")
	write(t, tok, "0123456789abcdef")
	t.Setenv("HOME", home)
	t.Setenv("SHELL", "/bin/sh")
	for _, p := range []string{".local/bin/claude", ".local/bin/codex", ".opencode/bin/opencode", ".local/bin/qwen4", ".local/bin/unsensored", ".local/bin/agy"} {
		write(t, filepath.Join(home, p), "#!/bin/sh\nfor a in \"$@\"; do printf '[%s]\\n' \"$a\"; done > \"$HOME/$(basename \"$0\").args\"; pwd >> \"$HOME/$(basename \"$0\").args\"\n[ -e fail ] && echo no login && exit 3\nexec sleep 60\n")
		os.Chmod(filepath.Join(home, p), 0o755)
	}
	sock := filepath.Join(d, "s")
	tm := exec.Command("tmux", "-S", sock, "-f", "/dev/null", "new-session", "-d", "-s", "keep", "sleep", "60")
	if out, err := tm.CombinedOutput(); err != nil {
		t.Skip("tmux:", string(out))
	}
	defer exec.Command("tmux", "-S", sock, "kill-server").Run()
	mux := http.NewServeMux()
	(&Service{Opts: claudestate.Options{ClaudeDir: home + "/.claude", CodexDir: home + "/.codex", OpenCodeDir: "-"}, TokenPath: tok, SocketDir: d,
		Models: func() ([]Model, bool) {
			return []Model{{ID: "opencode/big-pickle", Name: "Big Pickle"}, {ID: "x/y/z", Name: "Z"}}, true
		}}).Register(mux)
	do := func(m, path, body string) (int, string) {
		r := httptest.NewRequest(m, path, strings.NewReader(body))
		r.Header.Set(Header, "0123456789abcdef")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w.Code, w.Body.String()
	}
	wait := func(file, want string) {
		t.Helper()
		var b []byte
		for range 60 {
			if b, _ = os.ReadFile(file); strings.Contains(string(b), want) {
				return
			}
			time.Sleep(100 * time.Millisecond)
		}
		scr, _ := exec.Command("sh", "-c", "for s in $(tmux -S "+sock+" list-sessions -F '#{session_name}'); do echo == $s; tmux -S "+sock+" capture-pane -p -t $s | grep .; done").CombinedOutput()
		t.Fatalf("no %q in %q\n%s", want, b, scr)
	}
	if _, b := do("GET", "/talk/new", ""); strings.Count(b, `"ok":true`) != 6 {
		t.Error("programs:", b)
	}
	const ask = `l'été $HOME; -x`
	os.MkdirAll(home+"/a b", 0o755)
	if c, b := do("POST", "/talk/new", `{"cwd":"~/a b","prompt":"`+ask+`"}`); c != 200 {
		t.Fatal(c, b)
	}
	wait(home+"/claude.args", "[--]\n["+ask+"]\n"+home+"/a b\n")
	if c, b := do("POST", "/talk/new", `{"agent":"opencode","cwd":"~/it's/new","create":true,"prompt":"`+ask+`"}`); c != 200 || !strings.Contains(b, `"ses_`) {
		t.Fatal(c, b)
	}
	wait(home+"/opencode.args", "[--prompt="+ask+"]\n"+home+"/it's/new\n")
	// With a model, the session is made first, and holds the first request.
	if _, b := do("GET", "/talk/new/models", ""); !strings.Contains(b, `"id":"opencode/big-pickle","name":"Big Pickle","brain":"big-pickle"`) || !strings.Contains(b, `"known":true`) {
		t.Error("models:", b)
	}
	if err := os.WriteFile(home+"/.opencode/bin/opencode", []byte("#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$HOME/model.args\"\n[ \"$1\" = api ] && exit 0\nexec sleep 60\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	c, b := do("POST", "/talk/new", `{"agent":"opencode","model":"x/y/z","cwd":"~/a b","prompt":"`+ask+`"}`)
	sid := regexp.MustCompile(`ses_[0-9a-f]+`).FindString(b)
	if c != 200 || sid == "" {
		t.Fatal(c, b)
	}
	wait(home+"/model.args", `api POST /api/session -d {"id":"`+sid+`","location":{"directory":"`+home+`/a b"},"model":{"id":"y/z","providerID":"x"}}
api POST /api/session/`+sid+`/prompt -d {"text":"`+ask+`"}
--session `+sid+"\n")
	if c, b := do("POST", "/talk/new", `{"agent":"qwen4","cwd":"~/a b","prompt":"`+ask+`"}`); c != 200 || !strings.Contains(b, `"ses_`) || !strings.Contains(b, `"qwen4-`) {
		t.Fatal(c, b)
	}
	wait(home+"/qwen4.args", "[--prompt="+ask+"]\n"+home+"/a b\n")
	c, b = do("POST", "/talk/new", `{"agent":"unsensored","cwd":"~/a b","prompt":"`+ask+`"}`)
	if sid = regexp.MustCompile(`ses_[0-9a-f]+`).FindString(b); c != 200 || sid == "" || !strings.Contains(b, `"unsensored-`) {
		t.Fatal(c, b)
	}
	wait(home+"/unsensored.args", "[--session]\n["+sid+"]\n[--prompt="+ask+"]\n"+home+"/a b\n")
	if c, b := do("POST", "/talk/new", `{"agent":"agy","cwd":"~/a b","prompt":"`+ask+`"}`); c != 200 || !strings.Contains(b, `"agy-`) {
		t.Fatal(c, b)
	}
	wait(home+"/agy.args", "[--prompt-interactive="+ask+"]\n"+home+"/a b\n")
	if c, b := do("POST", "/talk/new", `{"agent":"codex","cwd":"~/a b","trust":true,"prompt":"`+ask+`"}`); c != 200 {
		t.Fatal(c, b)
	}
	wait(home+"/codex.args", `[projects={"`+home+`/a b"={trust_level="trusted"}}]`)
	for _, b := range []string{`{"agent":"codex","cwd":"~"}`, `{"agent":"agy","cwd":"~"}`, `{"agent":"sh","cwd":"~"}`, `{"cwd":"~/none"}`, `{"agent":"opencode","cwd":"~","model":"opencode/none"}`, `{"agent":"claude","cwd":"~","model":"opencode/big-pickle"}`} {
		if c, _ := do("POST", "/talk/new", b); c != 400 {
			t.Error(b, c)
		}
	}

	// A program that stops at once says why.
	write(t, home+"/bad/fail", "")
	_, b = do("POST", "/talk/new", `{"cwd":"~/bad"}`)
	name := regexp.MustCompile(`claude-[0-9a-f]{8}`).FindString(b[strings.Index(b, "tmux"):])
	for range 60 {
		if _, b = do("GET", "/talk/new/"+name+"/start", ""); strings.Contains(b, `"failed"`) {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if !strings.Contains(b, `"failed"`) || !strings.Contains(b, "no login") {
		t.Error("why it failed:", b)
	}
	if c, _ := do("POST", "/talk/new/"+name+"/start", `{"stop":true}`); c != 204 {
		t.Error("stop:", c)
	}
}

func TestFolder(t *testing.T) {
	d := t.TempDir()
	t.Setenv("HOME", d)
	write(t, d+"/.claude.json", `{"projects":{"`+d+`":{"hasTrustDialogAccepted":true},"`+d+`/ok":{"hasTrustDialogAccepted":true},"`+d+`/no":{"hasTrustDialogAccepted":false}}}`)
	write(t, d+"/.codex/config.toml", "[projects.\""+d+"/ok\"]\ntrust_level = \"trusted\"\n[x]\n")
	write(t, d+"/ok/sub/f", "")
	write(t, d+"/repo/.git/HEAD", "")
	s := &Service{Opts: claudestate.Options{ClaudeDir: d + "/.claude", CodexDir: d + "/.codex"}}
	for dir, want := range map[string][2]bool{"/ok": {true, true}, "/ok/sub": {true, false}, "/repo": {false, false}, "": {false, false}} {
		if a, b := s.claudeTrusts(d+dir), s.codexTrusts(d+dir); a != want[0] || b != want[1] {
			t.Error(dir, a, b)
		}
	}
	w := httptest.NewRecorder()
	s.folder(w, httptest.NewRequest("GET", "/talk/new/folder?path=~/", nil))
	if b := w.Body.String(); !strings.Contains(b, `"dirs":["ok","repo"]`) || !strings.Contains(b, `"exists":true`) {
		t.Error(b)
	}
}
