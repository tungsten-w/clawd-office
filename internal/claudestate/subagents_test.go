package claudestate

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSubagents(t *testing.T) {
	now := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	f := newFixture(t)
	f.session(100, "sess-0001", "/w", "busy", now, true, userPrompt)
	tr, _ := filepath.Glob(filepath.Join(f.claude, "projects", "*", "sess-0001.jsonl"))
	if len(tr) != 1 {
		t.Fatal(tr)
	}
	dir := filepath.Join(strings.TrimSuffix(tr[0], ".jsonl"), "subagents")
	must(t, os.MkdirAll(dir, 0o755))
	add := func(id, meta string, at time.Time, lines ...string) {
		for name, s := range map[string]string{".meta.json": meta, ".jsonl": strings.Join(lines, "\n") + "\n"} {
			p := filepath.Join(dir, "agent-"+id+name)
			must(t, os.WriteFile(p, []byte(s), 0o600))
			must(t, os.Chtimes(p, at, at))
		}
	}
	ask := `{"type":"user","isSidechain":true,"timestamp":"2026-12-28T11:59:00Z","message":{"content":"look for it"}}`
	tool := `{"type":"assistant","isSidechain":true,"timestamp":"2026-12-28T11:59:10Z","message":{"model":"claude-haiku-5-5","content":[{"type":"tool_use","id":"t1","name":"Grep","input":{}}]}}`
	add("run1", `{"agentType":"Explore","description":"Secret plan","model":"claude-haiku-5-5"}`, now.Add(-time.Minute), ask, tool)
	add("kid1", `{"agentType":"not a slug!","description":"Child","parentAgentId":"run1"}`, now.Add(-time.Second), ask)
	add("end1", `{"agentType":"web-fetch","description":"Read a page","finished":true}`, now.Add(-time.Hour), ask)
	add("cut1", `{"agentType":"fork","description":"Cut off"}`, now.Add(-time.Hour), ask, tool)

	a := f.scan(now).Agents[0]
	got := map[string]Sub{}
	for _, s := range a.Subs {
		got[s.ID] = s
	}
	if len(got) != 4 || a.SubsDone != 2 {
		t.Fatalf("%d done, %+v", a.SubsDone, a.Subs)
	}
	if s := got["agent-run1"]; s.State != Working || s.Tool != "Grep" || s.Type != "Explore" || s.Done || s.Parent != "" {
		t.Errorf("running: %+v", s)
	}
	if s := got["agent-kid1"]; s.State != Thinking || s.Type != "subagent" || s.Parent != "agent-run1" {
		t.Errorf("nested: %+v", s)
	}
	if !got["agent-end1"].Done || !got["agent-cut1"].Done {
		t.Errorf("finished: %+v", a.Subs)
	}
	if b, _ := json.Marshal(a); strings.Contains(string(b), "Secret") {
		t.Error("the task of a subagent is in the open snapshot")
	}
	opts := Options{ClaudeDir: f.claude, ProcDir: f.proc}
	if ts := Titles(opts); ts["agent-run1"] != "Secret plan" {
		t.Errorf("titles: %v", ts)
	}
	p, ok := FindSubagent(opts, "agent-run1")
	if ms := Conversation(p, 1<<20, 10); !ok || len(ms) != 2 || ms[0].Text != "look for it" || ms[1].Tool != "Grep" {
		t.Errorf("conversation: %v %+v", ok, ms)
	}
	for _, id := range []string{"agent-none", "agent-../../x", "sess-0001", ""} {
		if _, ok := FindSubagent(opts, id); ok {
			t.Errorf("%q found", id)
		}
	}
	// It finishes: seen at once.
	add("run1", `{"agentType":"Explore","description":"Secret plan","finished":true}`, now, ask, tool)
	if a := f.scan(now).Agents[0]; a.SubsDone != 3 {
		t.Errorf("%d done after the end", a.SubsDone)
	}
}

func TestLinkParents(t *testing.T) {
	proc := t.TempDir()
	for pid, ppid := range map[string]string{"10": "1", "11": "10", "12": "11", "20": "1", "21": "20"} {
		must(t, os.MkdirAll(filepath.Join(proc, pid), 0o755))
		must(t, os.WriteFile(filepath.Join(proc, pid, "stat"), []byte(pid+" (a b) S "+ppid+" 0"), 0o644))
	}
	l := []Agent{{SessionID: "parent", PID: 10}, {SessionID: "child", PID: 12}, {SessionID: "s1", PID: 20}, {SessionID: "s2", PID: 20}, {SessionID: "s3", PID: 21}}
	linkParents(Options{ProcDir: proc, ClaudeDir: "-", CodexDir: "-"}, l)
	for i, want := range []string{"", "parent", "", "", ""} {
		if l[i].Parent != want {
			t.Errorf("%s: parent %q, want %q", l[i].SessionID, l[i].Parent, want)
		}
	}
}
