package claudestate

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestTitles(t *testing.T) {
	f := newFixture(t)
	now := time.Now()
	ai := func(s string) string { return `{"type":"ai-title","aiTitle":"` + s + `","sessionId":"x"}` }
	f.session(1, "named", "/a", "idle", now, true, ai("older words"))
	f.session(2, "derived", "/b", "idle", now, true, ai("Old"), userPrompt, ai("Fix  the login page"))
	f.session(3, "none", "/c", "idle", now, true, userPrompt)
	f.session(4, "gone", "/d", "idle", now, false, ai("A dead session"))
	f.session(5, "long", "/e", "idle", now, true, ai(strings.Repeat("é", 200)))
	p := filepath.Join(f.claude, "sessions", "1.json")
	raw, err := os.ReadFile(p)
	must(t, err)
	must(t, os.WriteFile(p, []byte(strings.Replace(string(raw), `"name":"s-1"`, `"name":"Repair the door","nameSource":"auto"`, 1)), 0o644))

	got := Titles(Options{ClaudeDir: f.claude, ProcDir: f.proc, OpenCodeDir: "-"})
	if len(got) != 3 || got["named"] != "Repair the door" || got["derived"] != "Fix the login page" || len([]rune(got["long"])) != 80 {
		t.Fatalf("titles: %q", got)
	}
	// Titles come from the conversation: the open snapshot must not hold them.
	b, _ := json.Marshal(f.scan(now))
	if s := string(b); strings.Contains(s, "Repair") || strings.Contains(s, "login page") {
		t.Fatalf("a title leaked: %s", s)
	}
}

func TestCodexTitles(t *testing.T) {
	dir := t.TempDir()
	must(t, os.WriteFile(filepath.Join(dir, "session_index.jsonl"), []byte(`{"id":"a","thread_name":"first"}
not json
{"id":"b","thread_name":"other"}
{"id":"a","thread_name":"renamed"}
`), 0o600))
	if got := codexTitles(dir); got["a"] != "renamed" || got["b"] != "other" {
		t.Fatalf("codex titles: %q", got)
	}
}
