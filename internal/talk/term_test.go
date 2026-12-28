package talk

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

func TestParseFrame(t *testing.T) {
	f, err := parseFrame("80,24,5,2,1,1,0,1,0,1,,7\na\n\x1b[31mb\n\n")
	if err != nil || f.Cols != 80 || f.Rows != 24 || f.X != 5 || f.Y != 2 || !f.Cursor || !f.Alt || f.Mouse != 1002 || !f.SGR || f.AppCur || f.history != 7 || f.Screen != "a\n\x1b[31mb\n" {
		t.Errorf("%+v %v", f, err)
	}
	for _, bad := range []string{"", "x", "1,2\nz", "0,0,0,0,0,0,0,0,0,0,0,0\n"} {
		if _, err := parseFrame(bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
}

// With a real tmux: every byte reaches the program, and its screen comes back.
func TestTerminalForReal(t *testing.T) {
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("no tmux")
	}
	d := t.TempDir()
	sock := filepath.Join(d, "s")
	run := func(args ...string) string {
		out, err := exec.Command("tmux", append([]string{"-S", sock, "-f", "/dev/null"}, args...)...).CombinedOutput()
		if err != nil {
			t.Skipf("tmux: %v %s", err, out)
		}
		return strings.TrimSpace(string(out))
	}
	got := filepath.Join(d, "got")
	// Raw first: once the screen shows, a Ctrl-C must not kill it.
	run("new-session", "-d", "-x", "40", "-y", "6", `stty raw -echo; printf '\033[31mrouge\033[0m\033[?2004h'; exec cat > `+got)
	defer exec.Command("tmux", "-S", sock, "kill-server").Run()
	pid, _ := strconv.Atoi(run("list-panes", "-F", "#{pane_pid}"))
	stat, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		t.Skip("no /proc")
	}
	start := strings.Fields(string(stat)[strings.LastIndex(string(stat), ")")+1:])[19]
	home := filepath.Join(d, "claude")
	os.MkdirAll(filepath.Join(home, "sessions"), 0o755)
	const sid = "aaaaaaaa-1111"
	b, _ := json.Marshal(map[string]any{"pid": pid, "sessionId": sid, "cwd": "/tmp", "procStart": start, "status": "idle", "kind": "interactive"})
	os.WriteFile(filepath.Join(home, "sessions", strconv.Itoa(pid)+".json"), b, 0o644)
	tok := filepath.Join(d, "token")
	os.WriteFile(tok, []byte("0123456789abcdef"), 0o600)

	mux := http.NewServeMux()
	(&Service{Opts: claudestate.Options{ClaudeDir: home}, TokenPath: tok, SocketDir: d}).Register(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	do := func(m, p, body, token string) *http.Response {
		r, _ := http.NewRequestWithContext(ctx, m, srv.URL+"/talk/"+sid+p, strings.NewReader(body))
		r.Header.Set(Header, token)
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	const T = "0123456789abcdef"
	for _, p := range [][2]string{{"GET", "/term"}, {"POST", "/input"}} {
		if c := do(p[0], p[1], `{"data":"x"}`, "wrong").StatusCode; c != 401 {
			t.Error(p, c)
		}
	}
	res := do("GET", "/term", "", T)
	defer res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatal(res.Status)
	}
	sc := bufio.NewScanner(res.Body)
	seen := false
	for sc.Scan() && !seen {
		if data, ok := strings.CutPrefix(sc.Text(), "data: "); ok {
			var f Frame
			json.Unmarshal([]byte(data), &f)
			seen = f.Cols == 40 && f.Rows == 6 && strings.Contains(f.Screen, "\x1b[31mrouge")
		}
	}
	if !seen {
		t.Fatal("screen not seen")
	}
	for _, body := range []string{`{"data":"/é\u001b[A\u0003\r"}`, `{"paste":"a\nb\u001b[201~"}`} {
		if c := do("POST", "/input", body, T).StatusCode; c != 204 {
			t.Error(body, c)
		}
	}
	for _, body := range []string{`{}`, `x`, `{"data":"a","paste":"b"}`, `{"data":"` + strings.Repeat("a", maxInput+1) + `"}`} {
		if c := do("POST", "/input", body, T).StatusCode; c != 400 {
			t.Error("accepted:", len(body), c)
		}
	}
	want := "/é\x1b[A\x03\r\x1b[200~a\rb[201~\x1b[201~"
	var raw []byte
	for i := 0; i < 50 && len(raw) < len(want); i++ {
		time.Sleep(50 * time.Millisecond)
		raw, _ = os.ReadFile(got)
	}
	if string(raw) != want {
		t.Errorf("got %q, want %q", raw, want)
	}
}
