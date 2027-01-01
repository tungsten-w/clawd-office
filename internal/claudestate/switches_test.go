package claudestate

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestLimitOfTheOtherAccount(t *testing.T) {
	now := time.Date(2026, 11, 23, 10, 30, 0, 0, time.UTC)
	const limit = `{"type":"assistant","isApiErrorMessage":true,"error":"rate_limit","timestamp":"2026-11-23T10:00:05Z","quotaLimits":{"resetsAt":1795431600,"rateLimitType":"five_hour"},"message":{"content":[{"type":"text","text":"limit"}]}}`
	for _, c := range []struct {
		name, log string
		limited   bool
	}{
		{"no switch", "", true},
		{"switch before the limit", "2026-11-23T09:00:00 switch A B\n", true},
		{"switch since", "2026-11-23T10:10:00 switch A B\n", false},
		{"answer of the old account just after", "2026-11-23T10:00:04 switch A B\n", false},
		{"there and back", "2026-11-23T10:10:00 switch A B\n2026-11-23T10:20:00 switch B A\n", true},
		{"signed out, then the same", "2026-11-23T10:10:00 switch B B\n", true},
		{"unreadable lines", "hello\n2026-11-23 switch A B\nx switch A B\n", true},
	} {
		f := newFixture(t)
		f.session(1, "lim", "/l", "idle", now, true, userPrompt, limit)
		must(t, os.WriteFile(filepath.Join(f.claude, "account-switches"), []byte(c.log), 0o600))
		if a := f.scan(now).Agents[0]; a.Limited != c.limited || (a.LimitResets != nil) != c.limited {
			t.Errorf("%s: %+v", c.name, a)
		}
	}
}
