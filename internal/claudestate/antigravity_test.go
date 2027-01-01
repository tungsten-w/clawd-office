//go:build linux

package claudestate

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const agyTestID = "118237ae-5b04-4e53-8faa-d9f107cca1a5"

const (
	agyUser   = `{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT","status":"DONE","created_at":"2026-12-29T21:05:32Z","content":"<USER_REQUEST>\nSay hi\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nsecret\n</ADDITIONAL_METADATA>"}`
	agyRun    = `{"step_index":1,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-12-29T21:05:33Z","model":"gemini-helium-high","tool_calls":[{"name":"run_command","args":{"CommandLine":"\"echo hi\"","toolSummary":"\"Say hi\""}},{"name":"edit_file","args":{"Path":"\"/p/a.go\"","Target":"\"x\"","Replacement":"\"y\""}}]}`
	agyRan    = `{"step_index":2,"source":"MODEL","type":"GENERIC","status":"DONE","created_at":"2026-12-29T21:05:34Z","content":"Created At: 2026-12-29T22:05:34+01:00\nCompleted At: 2026-12-29T22:05:41+01:00\nhi"}`
	agyEdited = `{"step_index":3,"source":"MODEL","type":"GENERIC","status":"ERROR","created_at":"2026-12-29T21:05:35Z","error":"no","content":"no"}`
	agyStop   = `{"step_index":2,"source":"MODEL","type":"GENERIC","status":"CANCELED","created_at":"2026-12-29T21:05:34Z","content":"Step was canceled"}`
	agyDone   = `{"step_index":4,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-12-29T21:05:41Z","model":"gemini-helium-high","content":"Done."}`
	agyFailed = `{"step_index":4,"source":"SYSTEM","type":"ERROR_MESSAGE","status":"DONE","created_at":"2026-12-29T21:05:41Z","error":"bad","content":"bad"}`
)

// agyHome holds one open conversation, run by process 44.
func agyHome(t *testing.T) Options {
	t.Helper()
	d := t.TempDir()
	o := Options{ClaudeDir: d, CodexDir: "-", OpenCodeDir: "-", AgyDir: filepath.Join(d, "agy"), ProcDir: filepath.Join(d, "proc")}
	o.defaults()
	must(t, os.MkdirAll(filepath.Dir(agyTranscript(o, agyTestID)), 0o700))
	must(t, os.MkdirAll(filepath.Join(o.AgyDir, "presence"), 0o700))
	must(t, os.MkdirAll(filepath.Join(o.AgyDir, "cache"), 0o700))
	lock := filepath.Join(o.AgyDir, "presence", agyTestID+".lock")
	must(t, os.WriteFile(lock, nil, 0o600))
	info, err := os.Stat(lock)
	must(t, err)
	must(t, os.MkdirAll(o.ProcDir, 0o700))
	must(t, os.WriteFile(filepath.Join(o.ProcDir, "locks"), []byte("1: FLOCK ADVISORY WRITE 44 "+lockKey(info)+" 0 EOF\n"), 0o600))
	must(t, os.WriteFile(filepath.Join(o.ProcDir, "stat"), []byte("cpu 0\nbtime 1000000000\n"), 0o600))
	agyProc(t, o, 44, 1, 0)
	must(t, os.Symlink("/home/u/acme", filepath.Join(o.ProcDir, "44", "cwd")))
	return o
}

func agyProc(t *testing.T, o Options, pid, parent int, ticks int64) {
	t.Helper()
	dir := filepath.Join(o.ProcDir, fmt.Sprint(pid))
	must(t, os.MkdirAll(dir, 0o700))
	must(t, os.WriteFile(filepath.Join(dir, "stat"), fmt.Appendf(nil, "%d (agy) S %d 1 1 34828 0%s %d 0", pid, parent, strings.Repeat(" 0", 13), ticks), 0o600))
}

func TestAgyStates(t *testing.T) {
	o := agyHome(t)
	at := time.Date(2026, 12, 29, 21, 5, 33, 0, time.UTC)
	for _, c := range []struct {
		name  string
		lines []string
		after time.Duration
		want  State
		tool  string
		waits string
	}{
		{"asked", []string{agyUser}, 2 * time.Second, Thinking, "", ""},
		{"cancelled before any answer", []string{agyUser}, 5 * time.Minute, Idle, "", ""},
		{"tool", []string{agyUser, agyRun}, time.Second, Working, "Bash", ""},
		{"asks to run", []string{agyUser, agyRun}, 9 * time.Second, Waiting, "Bash", "permission"},
		{"asks to edit", []string{agyUser, agyRun, agyRan}, 9 * time.Second, Waiting, "Edit", "permission"},
		{"thinks again", []string{agyUser, agyRun, agyRan, agyEdited}, 9 * time.Second, Thinking, "", ""},
		{"cancelled", []string{agyUser, agyRun, agyStop}, 9 * time.Second, Idle, "", ""},
		{"done", []string{agyUser, agyRun, agyRan, agyEdited, agyDone}, 9 * time.Second, Idle, "", ""},
		{"asleep", []string{agyUser, agyDone}, time.Hour, Sleeping, "", ""},
		{"error", []string{agyUser, agyFailed}, 9 * time.Second, Error, "", ""},
	} {
		must(t, os.WriteFile(agyTranscript(o, agyTestID), []byte(strings.Join(c.lines, "\n")+"\n"), 0o600))
		snap, err := Scan(o, at.Add(c.after))
		must(t, err)
		if len(snap.Agents) != 1 {
			t.Fatal(c.name, snap.Agents)
		}
		a := snap.Agents[0]
		if a.State != c.want || a.Tool != c.tool || a.WaitingFor != c.waits {
			t.Errorf("%s: %s %q %q", c.name, a.State, a.Tool, a.WaitingFor)
		}
		if a.SessionID != "agy-"+agyTestID || a.PID != 44 || a.Project != "acme" || a.Look() != "gemini" {
			t.Errorf("%s: %+v", c.name, a)
		}
	}
	// Its folder, when the link of the process cannot be read.
	must(t, os.Remove(filepath.Join(o.ProcDir, "44", "cwd")))
	must(t, os.WriteFile(filepath.Join(o.AgyDir, "cache", "last_conversations.json"), []byte(`{"/home/u/other":"`+agyTestID+`"}`), 0o600))
	if snap, _ := Scan(o, at); snap.Agents[0].Cwd != "/home/u/other" {
		t.Error("folder:", snap.Agents[0].Cwd)
	}
	// An MCP tool.
	mcp := strings.Replace(agyRun, `"name":"run_command","args":{`, `"name":"call_mcp_tool","args":{"ServerName":"\"clawd-office\"","ToolName":"\"lire\"",`, 1)
	must(t, os.WriteFile(agyTranscript(o, agyTestID), []byte(agyUser+"\n"+mcp+"\n"), 0o600))
	if snap, _ := Scan(o, at.Add(40*time.Second)); snap.Agents[0].State != Working || snap.Agents[0].Tool != "mcp__clawd-office__lire" {
		t.Error("mcp:", snap.Agents[0].State, snap.Agents[0].Tool)
	}
	if snap, _ := Scan(o, at.Add(2*time.Minute)); snap.Agents[0].State != Waiting {
		t.Error("mcp, asks:", snap.Agents[0].State)
	}
	// The command runs: no permission is awaited.
	must(t, os.WriteFile(agyTranscript(o, agyTestID), []byte(agyUser+"\n"+agyRun+"\n"), 0o600))
	agyProc(t, o, 45, 44, (at.Unix()-1000000000)*100)
	if snap, _ := Scan(o, at.Add(9*time.Second)); snap.Agents[0].State != Working {
		t.Error("running:", snap.Agents[0].State)
	}
	// Closed: the lock file stays, nobody holds it.
	must(t, os.WriteFile(filepath.Join(o.ProcDir, "locks"), nil, 0o600))
	if snap, _ := Scan(o, at); len(snap.Agents) != 0 {
		t.Error("closed session still visible")
	}
}

func TestAgyConversationAndPast(t *testing.T) {
	o := agyHome(t)
	path := agyTranscript(o, agyTestID)
	must(t, os.WriteFile(path, []byte(strings.Join([]string{agyUser, agyRun, agyRan, agyEdited, agyDone}, "\n")+"\n"), 0o600))
	ms := Conversation(path, 1<<20, 100)
	if len(ms) != 6 {
		t.Fatal(ms)
	}
	if ms[0].Role != "user" || ms[0].Text != "Say hi" {
		t.Error("request:", ms[0])
	}
	if ms[1].Tool != "Bash" || ms[1].Input["command"] != "echo hi" || ms[2].Input["file_path"] != "/p/a.go" {
		t.Error("tools:", ms[1], ms[2])
	}
	if ms[3].Ref != ms[1].ID || ms[4].Ref != ms[2].ID || ms[3].Text != "hi" || !ms[4].Error {
		t.Error("results:", ms[3], ms[4])
	}
	if ms[5].Text != "Done." || ms[5].Model != "gemini-helium-high" {
		t.Error("answer:", ms[5])
	}
	id := "agy-" + agyTestID
	if s, ok := FindSession(o, id); !ok || s.IsClaude() || !s.Alone() || Titles(o)[id] != "Say hi" || SessionPIDs(o)[44] != id {
		t.Error("session:", s, ok)
	}

	must(t, os.WriteFile(filepath.Join(o.AgyDir, "cache", "last_conversations.json"), []byte(`{"/home/u/acme":"`+agyTestID+`"}`), 0o600))
	all := func(Past) bool { return true }
	if l := PastSessions(o, 9, all); len(l) != 0 {
		t.Error("open, yet past:", l)
	}
	must(t, os.WriteFile(filepath.Join(o.ProcDir, "locks"), nil, 0o600))
	l := PastSessions(o, 9, all)
	if len(l) != 1 || l[0].SessionID != id || l[0].Agent != "agy" || l[0].Title != "Say hi" || l[0].Cwd != "/home/u/acme" || l[0].Brain != "gemini" {
		t.Fatal(l)
	}
	if p, ok := FindPast(o, id); !ok || p.Held {
		t.Error(p, ok)
	}
	if w := WorkOf(o, l[0]); w.Asked != 1 || w.Commands != 1 || w.Changed != 1 || w.Answer != "Done." {
		t.Errorf("%+v", w)
	}
}
