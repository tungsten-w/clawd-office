package claudestate

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type fixture struct {
	t      *testing.T
	claude string
	proc   string
}

func newFixture(t *testing.T) *fixture {
	d := t.TempDir()
	f := &fixture{t: t, claude: filepath.Join(d, "claude"), proc: filepath.Join(d, "proc")}
	must(t, os.MkdirAll(filepath.Join(f.claude, "sessions"), 0o755))
	return f
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

// session writes a session registry file and, if live, a fake /proc entry.
func (f *fixture) session(pid int, id, cwd, status string, updated time.Time, live bool, transcript ...string) {
	f.t.Helper()
	js := fmt.Sprintf(`{"pid":%d,"sessionId":%q,"cwd":%q,"procStart":"4242","name":"s-%d","status":%q,"statusUpdatedAt":%d,"version":"2.1.330"}`,
		pid, id, cwd, pid, status, updated.UnixMilli())
	must(f.t, os.WriteFile(filepath.Join(f.claude, "sessions", fmt.Sprintf("%d.json", pid)), []byte(js), 0o644))
	// A secret-looking key file that must never be read.
	must(f.t, os.WriteFile(filepath.Join(f.claude, "sessions", fmt.Sprintf("%d.abc.key", pid)), []byte("SECRET"), 0o000))
	if live {
		dir := filepath.Join(f.proc, fmt.Sprint(pid))
		must(f.t, os.MkdirAll(dir, 0o755))
		fields := make([]string, 50)
		for i := range fields {
			fields[i] = "0"
		}
		fields[19] = "4242" // starttime = field 22
		stat := fmt.Sprintf("%d (claude code) %s", pid, strings.Join(fields, " "))
		must(f.t, os.WriteFile(filepath.Join(dir, "stat"), []byte(stat), 0o644))
	}
	if len(transcript) > 0 {
		pd := filepath.Join(f.claude, "projects", encodeCwd(cwd))
		must(f.t, os.MkdirAll(pd, 0o755))
		must(f.t, os.WriteFile(filepath.Join(pd, id+".jsonl"), []byte(strings.Join(transcript, "\n")+"\n"), 0o644))
	}
}

func (f *fixture) scan(now time.Time) Snapshot {
	f.t.Helper()
	s, err := Scan(Options{ClaudeDir: f.claude, ProcDir: f.proc}, now)
	must(f.t, err)
	return s
}

const (
	userPrompt = `{"type":"user","timestamp":"2026-11-23T10:00:00Z","message":{"role":"user","content":"please edit the secret plan"}}`
	editUse    = `{"type":"assistant","timestamp":"2026-11-23T10:00:01Z","message":{"content":[{"type":"thinking","thinking":"hmm"},{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"/w/main.go","old_string":"PRIVATE","new_string":"x"}}]}}`
	editDone   = `{"type":"user","timestamp":"2026-11-23T10:00:02Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}`
	bashUse    = `{"type":"assistant","timestamp":"2026-11-23T10:00:03Z","message":{"content":[{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"curl -H 'token: hunter2'","description":"secret desc"}}]}}`
	bashFail   = `{"type":"user","timestamp":"2026-11-23T10:00:04Z","message":{"content":[{"type":"tool_result","tool_use_id":"t2","is_error":true,"content":"boom"}]}}`
	taskUse    = `{"type":"assistant","timestamp":"2026-11-23T10:00:05Z","message":{"content":[{"type":"tool_use","id":"t3","name":"Agent","input":{"prompt":"go"}}]}}`
	sideUse    = `{"type":"assistant","isSidechain":true,"timestamp":"2026-11-23T10:00:06Z","message":{"content":[{"type":"tool_use","id":"t9","name":"Read","input":{"file_path":"/side"}}]}}`
	noise      = `{"type":"api-request-blob","content":[{"type":"tool_use","name":"Nope"}]}`
)

func TestStates(t *testing.T) {
	now := time.Date(2026, 11, 23, 10, 0, 10, 0, time.UTC)
	cases := []struct {
		name, status string
		updated      time.Time
		transcript   []string
		want         State
		tool, file   string
	}{
		{"working edit", "busy", now, []string{userPrompt, editUse, noise}, Working, "Edit", "/w/main.go"},
		{"thinking", "busy", now, []string{userPrompt, editUse, editDone}, Thinking, "", ""},
		{"bash no command leak", "busy", now, []string{userPrompt, bashUse}, Working, "Bash", ""},
		{"error after failed tool", "busy", now, []string{userPrompt, bashUse, bashFail}, Error, "", ""},
		{"delegating", "busy", now, []string{userPrompt, taskUse, sideUse}, Delegating, "Agent", ""},
		{"waiting", "waiting", now, []string{userPrompt, editUse}, Waiting, "Edit", "/w/main.go"},
		{"idle", "idle", now.Add(-time.Minute), []string{userPrompt, editUse, editDone}, Idle, "", ""},
		{"sleeping", "idle", now.Add(-time.Hour), nil, Sleeping, "", ""},
		{"stale tool cleared by new prompt", "busy", now, []string{editUse, userPrompt}, Thinking, "", ""},
		{"no transcript", "busy", now, nil, Thinking, "", ""},
	}
	for i, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newFixture(t)
			f.session(1000+i, fmt.Sprintf("sess-%d", i), "/home/u/proj.x", c.status, c.updated, true, c.transcript...)
			s := f.scan(now)
			if len(s.Agents) != 1 {
				t.Fatalf("want 1 agent, got %d", len(s.Agents))
			}
			a := s.Agents[0]
			if a.State != c.want || a.Tool != c.tool || a.File != c.file {
				t.Fatalf("got state=%s tool=%q file=%q, want %s %q %q", a.State, a.Tool, a.File, c.want, c.tool, c.file)
			}
			if a.Project != "proj.x" {
				t.Fatalf("project = %q", a.Project)
			}
		})
	}
}

func TestDeadAndReusedPIDsAreSkipped(t *testing.T) {
	now := time.Now()
	f := newFixture(t)
	f.session(1, "dead", "/a", "busy", now, false)
	f.session(2, "alive", "/b", "busy", now, true)
	f.session(3, "reused", "/c", "busy", now, true)
	// Simulate PID reuse: a different start time.
	stat, _ := os.ReadFile(filepath.Join(f.proc, "3", "stat"))
	must(t, os.WriteFile(filepath.Join(f.proc, "3", "stat"), []byte(strings.Replace(string(stat), "4242", "9999", 1)), 0o644))

	s := f.scan(now)
	if len(s.Agents) != 1 || s.Agents[0].SessionID != "alive" {
		t.Fatalf("got %+v", s.Agents)
	}
}

func TestNoPrivateContentInOutput(t *testing.T) {
	now := time.Date(2026, 11, 23, 10, 0, 10, 0, time.UTC)
	f := newFixture(t)
	f.session(7, "p", "/p", "busy", now, true, userPrompt, editUse, editDone, bashUse)
	s := f.scan(now)
	out := fmt.Sprintf("%+v", s)
	for _, secret := range []string{"secret", "hunter2", "PRIVATE", "curl", "hmm", "SECRET"} {
		if strings.Contains(out, secret) {
			t.Fatalf("output leaks %q: %s", secret, out)
		}
	}
}

func TestTailSkipsPartialLine(t *testing.T) {
	big := strings.Repeat("x", 1000)
	data := `{"type":"user","message":{"content":"` + big + `"}}` + "\n" + editUse + "\n"
	info := parseTail(strings.NewReader(data), int64(len(editUse)+200), false)
	if info.pending == nil || info.pending.name != "Edit" {
		t.Fatalf("got %+v", info)
	}
}

func TestEncodeCwd(t *testing.T) {
	if got := encodeCwd("/home/u/Documents/my_project.x"); got != "-home-u-Documents-my-project-x" {
		t.Fatal(got)
	}
}

func TestSessionNamesNeverCarryTitles(t *testing.T) {
	for _, c := range []struct{ name, source, want string }{
		{"helium-40", "derived", "helium-40"},
		{"Mettre à jour le repository et relancer les tests", "", "proj-abcd"},
		{"short title", "ai", "proj-abcd"},
		{"film-90", "ai", "proj-abcd"},
		{"", "", "proj-abcd"},
	} {
		got := safeName(sessionFile{Name: c.name, NameSource: c.source, SessionID: "abcdef", Cwd: "/x/proj"})
		if got != c.want {
			t.Errorf("%q/%q: got %q want %q", c.name, c.source, got, c.want)
		}
	}
}

func TestUsageLimit(t *testing.T) {
	now := time.Date(2026, 11, 23, 10, 0, 10, 0, time.UTC)
	limit := `{"type":"assistant","isApiErrorMessage":true,"error":"rate_limit","timestamp":"2026-11-23T10:00:05Z","quotaLimits":{"resetsAt":1795431600,"rateLimitType":"five_hour"},"message":{"content":[{"type":"text","text":"You've hit your 5-hour limit PRIVATE"}]}}`
	reply := `{"type":"assistant","timestamp":"2026-11-23T10:00:08Z","message":{"content":[{"type":"text","text":"ok"}]}}`
	f := newFixture(t)
	f.session(1, "lim", "/l", "idle", now, true, userPrompt, limit)
	f.session(2, "ok", "/o", "idle", now, true, userPrompt, limit, userPrompt, reply)
	s := f.scan(now)
	got := map[string]Agent{}
	for _, a := range s.Agents {
		got[a.SessionID] = a
	}
	l := got["lim"]
	if !l.Limited || l.LimitType != "five_hour" || l.LimitResets == nil || l.LimitResets.Unix() != 1795431600 {
		t.Fatalf("limited agent: %+v", l)
	}
	if got["ok"].Limited {
		t.Fatalf("limit not cleared by a later reply: %+v", got["ok"])
	}
	if out := fmt.Sprintf("%+v", s); strings.Contains(out, "PRIVATE") {
		t.Fatal("limit message text leaked")
	}
	// After the reset the agent is no longer limited.
	if s := f.scan(time.Unix(1795431600+1, 0)); s.Agents[0].Limited || s.Agents[1].Limited {
		t.Fatal("still limited after reset")
	}
}
