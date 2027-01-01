package talk

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

// Real processes: one that leaves when asked, one that hangs, a shared one.
func TestFire(t *testing.T) {
	d := t.TempDir()
	must(t, os.MkdirAll(filepath.Join(d, "sessions"), 0o755))
	tokPath := filepath.Join(d, "talk.token")
	must(t, os.WriteFile(tokPath, []byte(tok), 0o600))
	mux := http.NewServeMux()
	(&Service{Opts: claudestate.Options{ClaudeDir: d, CodexDir: filepath.Join(d, "codex"), OpenCodeDir: "-"}, TokenPath: tokPath, SocketDir: d}).Register(mux)
	ts := httptest.NewServer(mux)
	defer ts.Close()
	for i, c := range []struct {
		script string
		code   int
	}{{"echo; exec sleep 60", 204}, {"trap '' TERM; echo; while :; do sleep 1; done", 204}, {"echo; while :; do sleep 1; done", 409}} {
		args := []string{"-c", c.script}
		if c.code == 409 {
			args = append(args, "sh", "app-server")
		}
		cmd := exec.Command("sh", args...)
		out, err := cmd.StdoutPipe()
		must(t, err)
		must(t, cmd.Start())
		out.Read(make([]byte, 1)) // the trap is set
		gone := make(chan struct{})
		go func() { cmd.Wait(); close(gone) }()
		id := fmt.Sprintf("0000000%d-aaaa-bbbb-cccc-000000000000", i)
		must(t, os.WriteFile(filepath.Join(d, "sessions", fmt.Sprintf("%d.json", cmd.Process.Pid)), fmt.Appendf(nil, `{"pid":%d,"sessionId":%q,"cwd":"/w"}`, cmd.Process.Pid, id), 0o600))
		if res, _ := do(t, ts, "POST", "/talk/"+id+"/fire", "", ""); res.StatusCode != 401 {
			t.Fatal("no token:", res.StatusCode)
		}
		res, body := do(t, ts, "POST", "/talk/"+id+"/fire", tok, "")
		if res.StatusCode != c.code {
			t.Errorf("%s: %d %s", c.script, res.StatusCode, body)
		}
		if c.code == 409 {
			select {
			case <-gone:
				t.Error("a shared program was killed")
			default:
				cmd.Process.Kill()
			}
		}
		<-gone
	}
}

// Only the terminal whose command names the thread is ended.
func TestEndCodexClients(t *testing.T) {
	proc, thread := t.TempDir(), "01a2c313-26a2-7212-941a-c63cd0d30abf"
	run := func(args string) *exec.Cmd {
		cmd := exec.Command("sleep", "60")
		must(t, cmd.Start())
		t.Cleanup(func() { cmd.Process.Kill(); cmd.Wait() })
		d := filepath.Join(proc, fmt.Sprint(cmd.Process.Pid))
		must(t, os.MkdirAll(d, 0o755))
		must(t, os.WriteFile(filepath.Join(d, "comm"), []byte("codex\n"), 0o600))
		must(t, os.WriteFile(filepath.Join(d, "cmdline"), []byte(args), 0o600))
		return cmd
	}
	mine := run("codex\x00resume\x00" + thread + "\x00-C\x00/w\x00")
	moved := run("codex\x00resume\x00-C\x00/w\x00" + thread + "\x00--\x00go on\x00")
	others := []*exec.Cmd{run("codex\x00"), run("codex\x00app-server\x00"), run("codex\x00resume\x0001a2c313-0000-7212-941a-c63cd0d30abf\x00"), run("codex\x00look at " + thread + "\x00"), run("codex\x00--\x00resume\x00" + thread + "\x00")}
	(&Service{Opts: claudestate.Options{ProcDir: proc}}).endCodexClients(thread)
	mine.Wait()
	moved.Wait()
	for _, c := range others {
		if c.Process.Signal(syscall.Signal(0)) != nil {
			t.Error("ended", c.Process.Pid)
		}
	}
}
