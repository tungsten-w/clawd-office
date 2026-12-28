package claudestate

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestBrain(t *testing.T) {
	now := time.Date(2026, 11, 23, 10, 0, 10, 0, time.UTC)
	reply := func(model string) string {
		return `{"type":"assistant","timestamp":"2026-11-23T10:00:01Z","message":{"model":"` + model + `","content":[{"type":"text","text":"ok"}]}}`
	}
	for _, c := range []struct {
		lines []string
		look  string
	}{
		{[]string{reply("claude-opus-5-6")}, ""},
		{[]string{reply("deepseek-chat"), reply("<synthetic>")}, "deepseek"},
		{[]string{reply("deepseek/DeepSeek-V4"), userPrompt}, "deepseek"},
		{[]string{reply("deepseek-chat"), reply("claude-opus-5-6")}, ""},
	} {
		f := newFixture(t)
		f.session(100, "s1", "/w", "idle", now, true, c.lines...)
		if a := f.scan(now).Agents[0]; a.Look() != c.look || a.Provider != "" {
			t.Errorf("%v: look %q provider %q", c.lines, a.Look(), a.Provider)
		}
	}
	for model, look := range map[string]string{"gpt-6": "codex", "deepseek-reasoner": "deepseek"} {
		path := filepath.Join(t.TempDir(), "rollout.jsonl")
		must(t, os.WriteFile(path, []byte(`{"timestamp":"2026-11-23T10:00:00Z","type":"turn_context","payload":{"model":"`+model+`"}}`+"\n"), 0o600))
		o := Options{ClaudeDir: t.TempDir()}
		o.defaults()
		if a := codexAgent(o, Session{SessionID: "codex-123456789", Cwd: "/w", Transcript: path}, now); a.Look() != look || a.Provider != "codex" {
			t.Errorf("codex %s: look %q provider %q", model, a.Look(), a.Provider)
		}
	}
	if look := (Agent{Provider: "someone-new"}).Look(); look != "" {
		t.Errorf("unknown program drawn as %q", look)
	}
}
