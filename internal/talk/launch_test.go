package talk

import (
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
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
	write(t, d+"/sessions/"+strings.TrimSpace(pid)+".json", "{}")
	until("claude-cccc", `"state":"ready"`)
	if c, _ := do("POST", "claude-cccc", `{"trust":false}`); c != 409 {
		t.Error("closed a real session:", c)
	}
}
