package claudestate

import "testing"

// Commands Claude Code handles itself are "system" records.
func TestLocalCommands(t *testing.T) {
	got := parseMessages([]byte(`{"type":"system","subtype":"local_command","content":"<command-name>/model</command-name>\n<command-args>opus</command-args>"}`))
	if len(got) != 1 || got[0].Role != "user" || got[0].Text != "/model opus" {
		t.Errorf("%+v", got)
	}
	got = parseMessages([]byte(`{"type":"system","subtype":"local_command","content":"<local-command-stdout>\u001b[1mContext\u001b[22m 4%</local-command-stdout>"}`))
	if len(got) != 1 || got[0].Role != "output" || got[0].Text != "Context 4%" {
		t.Errorf("%+v", got)
	}
	if got = parseMessages([]byte(`{"type":"system","subtype":"local_command","content":"<local-command-stdout></local-command-stdout>"}`)); got != nil {
		t.Errorf("%+v", got)
	}
}
