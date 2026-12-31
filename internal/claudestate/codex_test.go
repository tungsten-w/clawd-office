package claudestate

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCodexLifecycle(t *testing.T) {
	f := newFixture(t)
	home := t.TempDir()
	const id = "01a27686-8fef-7ca1-9544-77902ebd608f"
	now := time.Now().UTC()
	o := Options{ProcDir: f.proc, ClaudeDir: filepath.Join(home, "missing"), CodexDir: home}
	dir := filepath.Join(home, "sessions", "2026", "12", "14")
	must(t, os.MkdirAll(dir, 0700))
	path := filepath.Join(dir, "rollout-2026-12-14T16-47-39-"+id+".jsonl")
	proc := filepath.Join(f.proc, "44")
	must(t, os.MkdirAll(filepath.Join(proc, "fd"), 0700))
	must(t, os.WriteFile(filepath.Join(proc, "comm"), []byte("codex\n"), 0600))
	fd := filepath.Join(proc, "fd", "7")
	must(t, os.Symlink(path, fd))
	transcript := `{"type":"session_meta","payload":{"id":"` + id + `","source":"cli","cwd":"/work/api"}}` + "\n"
	add := func(kind, p string) {
		transcript += fmt.Sprintf("{\"timestamp\":%q,\"type\":%q,\"payload\":%s}\n", now.Format(time.RFC3339Nano), kind, p)
		must(t, os.WriteFile(path, []byte(transcript), 0600))
	}
	check := func(want State) Agent {
		snap, err := Scan(o, now)
		must(t, err)
		b, _ := json.Marshal(snap)
		if strings.Contains(string(b), "SECRET") || len(snap.Agents) != 1 || snap.Agents[0].State != want || snap.Agents[0].Provider != "codex" {
			t.Fatalf("want %s, got %s", want, b)
		}
		return snap.Agents[0]
	}
	add("event_msg", `{"type":"task_started"}`)
	add("response_item", `{"type":"message","role":"developer","content":[{"type":"input_text","text":"SECRET"}]}`)
	add("response_item", `{"type":"message","role":"user","content":[{"type":"input_text","text":"bonjour"}]}`)
	check(Thinking)
	add("response_item", `{"type":"custom_tool_call","name":"exec","input":"SECRET","call_id":"c"}`)
	check(Working)
	add("response_item", `{"type":"custom_tool_call","name":"apply_patch","input":"*** Begin Patch\n*** Update File: api.go\n+SECRET","call_id":"c"}`)
	if check(Working).File != "api.go" {
		t.Fatal("missing patch path")
	}
	add("response_item", `{"type":"custom_tool_call_output","call_id":"c","output":"ok"}`)
	check(Thinking)
	add("response_item", `{"type":"function_call","name":"spawn_agent"}`)
	check(Delegating)
	add("response_item", `{"type":"function_call","name":"request_user_input"}`)
	check(Waiting)
	add("event_msg", `{"type":"error","message":"SECRET"}`)
	check(Error)
	add("response_item", `{"type":"message","role":"assistant","content":[{"type":"output_text","text":"salut"}]}`)
	add("event_msg", `{"type":"task_complete"}`)
	add("event_msg", fmt.Sprintf(`{"type":"token_count","rate_limits":{"primary":{"used_percent":100,"resets_at":%d}}}`, now.Unix()+60))
	a := check(Idle)
	if !a.Limited || a.Project != "api" {
		t.Fatal(a)
	}
	now = now.Add(time.Hour)
	if check(Sleeping).Limited {
		t.Fatal("expired limit")
	}
	s, ok := FindSession(o, a.SessionID)
	if !ok || s.NoTerminal || s.PID != 44 {
		t.Fatal(s)
	}
	msgs := Conversation(s.Transcript, 1<<20, 100)
	if len(msgs) != 7 || msgs[0].Text != "bonjour" || msgs[3].Ref != "c" || msgs[6].Text != "salut" {
		t.Fatal(msgs)
	}
	must(t, os.Remove(fd))
	snap, err := Scan(o, now)
	must(t, err)
	if len(snap.Agents) != 0 {
		t.Fatal("archived session still visible")
	}
}

func TestCodexUserThreads(t *testing.T) {
	now := time.Now()
	path := filepath.Join(t.TempDir(), "rollout.jsonl")
	for _, tc := range []struct {
		source, kind string
		age          time.Duration
		want         bool
	}{
		{`"vscode"`, "user", time.Minute, true},
		{`"vscode"`, "user", time.Hour, false},
		{`"cli"`, "user", time.Hour, true},
		{`{"subagent":{"thread_spawn":{}}}`, "", 0, false},
		{`"vscode"`, "guardian_review", 0, false},
	} {
		body := fmt.Sprintf(`{"type":"session_meta","payload":{"id":"a","cwd":"/work","source":%s,"thread_source":%q}}`, tc.source, tc.kind)
		must(t, os.WriteFile(path, []byte(body), 0600))
		must(t, os.Chtimes(path, now, now.Add(-tc.age)))
		if _, ok := codexMeta(path, "a", 42, now); ok != tc.want {
			t.Errorf("%+v got %v", tc, ok)
		}
	}
}

// A shared server holds both files even when one client exits.
func TestCodexTerminalExit(t *testing.T) {
	f := newFixture(t)
	home := t.TempDir()
	o := Options{ProcDir: f.proc, ClaudeDir: f.claude, CodexDir: home}
	now := time.Now().UTC().Truncate(time.Second)
	boot := now.Add(-time.Hour)
	write := func(path, data string) {
		must(t, os.MkdirAll(filepath.Dir(path), 0700))
		must(t, os.WriteFile(path, []byte(data), 0600))
	}
	write(filepath.Join(f.proc, "stat"), fmt.Sprintf("cpu  1 1 1 1\nbtime %d\n", boot.Unix()))
	process := func(pid string, tty, start int) {
		write(filepath.Join(f.proc, pid, "comm"), "codex\n")
		write(filepath.Join(f.proc, pid, "stat"), fmt.Sprintf("%s (codex) S 1 0 0 %d %s%d", pid, tty, strings.Repeat("0 ", 14), start*100))
	}
	process("50", 0, 10)
	process("51", 123, 100)
	process("52", 124, 120)
	const one = "01a27686-8fef-7ca1-9544-77902ebd608f"
	const two = "01a27686-8fef-7ca1-9544-77902ebd608a"
	fd := filepath.Join(f.proc, "50", "fd")
	must(t, os.MkdirAll(fd, 0700))
	for i, id := range []string{one, two} {
		path := filepath.Join(home, "sessions", "rollout-test-"+id+".jsonl")
		write(path, fmt.Sprintf(`{"type":"session_meta","payload":{"id":%q,"cwd":"/work","originator":"codex-tui","thread_source":"user","source":"vscode","timestamp":%q}}`, id, boot.Add(time.Duration(101+i*20)*time.Second).Format(time.RFC3339)))
		must(t, os.Symlink(path, filepath.Join(fd, fmt.Sprint(i))))
	}
	check := func(want ...int) {
		t.Helper()
		snap, err := Scan(o, now)
		must(t, err)
		if len(snap.Agents) != len(want) {
			t.Fatalf("want %v, got %+v", want, snap.Agents)
		}
		for _, pid := range want {
			ok := false
			for _, a := range snap.Agents {
				if a.PID == pid && a.AppServerPID == 50 {
					ok = true
				}
			}
			if !ok {
				t.Fatalf("missing pid %d: %+v", pid, snap.Agents)
			}
		}
	}
	check(51, 52)
	must(t, os.Remove(filepath.Join(f.proc, "52", "stat")))
	check(51)
	if _, ok := FindSession(o, "codex-"+two); ok {
		t.Fatal("closed session still reachable")
	}
	process("52", 124, 240) // same PID, new terminal
	check(51)
	write(filepath.Join(home, "shell_snapshots", fmt.Sprintf("%s.%d.sh", two, boot.Add(313*time.Second).UnixNano())), "")
	check(51, 52)
	process("53", 125, 2400) // resumed long after, it names its thread
	must(t, os.Remove(filepath.Join(f.proc, "51", "stat")))
	check(52)
	write(filepath.Join(f.proc, "53", "cmdline"), "codex\x00resume\x00-C\x00/work\x00"+one+"\x00")
	check(52, 53)
	must(t, os.Remove(filepath.Join(f.proc, "53", "stat")))
	check(52)
	must(t, os.Remove(filepath.Join(f.proc, "52", "stat")))
	check()
}
