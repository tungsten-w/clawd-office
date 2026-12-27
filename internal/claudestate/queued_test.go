package claudestate

import "testing"

// A prompt typed while Claude works is recorded as an attachment.
func TestQueuedPrompt(t *testing.T) {
	line := func(mode, kind, extra string) []byte {
		return []byte(`{"type":"attachment","timestamp":"2026-12-01T10:00:00Z"` + extra + `,"attachment":{"type":"queued_command","commandMode":"` + mode + `","prompt":"et les tests ?","origin":{"kind":"` + kind + `"}}}`)
	}
	if m := parseMessages(line("prompt", "human", "")); len(m) != 1 || m[0].Role != "user" || m[0].Text != "et les tests ?" || m[0].Time.IsZero() {
		t.Fatalf("%+v", m)
	}
	for _, l := range [][]byte{line("task-notification", "task-notification", ""), line("prompt", "peer", ""), line("prompt", "human", `,"isSidechain":true`)} {
		if m := parseMessages(l); m != nil {
			t.Errorf("shown: %+v", m)
		}
	}
	// A normal prompt that merely mentions the word is still a prompt.
	if m := parseMessages([]byte(`{"type":"user","message":{"content":"grep \"queued_command\""}}`)); len(m) != 1 {
		t.Errorf("%+v", m)
	}
}
