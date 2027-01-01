package claudestate

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The records are those Codex really writes when a turn is refused: an empty
// token_count, then a task_complete with the error.
func TestCodexRefused(t *testing.T) {
	at := time.Date(2026, 12, 28, 12, 43, 9, 0, time.Local)
	reset := time.Date(2026, 12, 28, 16, 18, 37, 0, time.Local)
	window := func(used int) string {
		return fmt.Sprintf(`{"type":"token_count","rate_limits":{"primary":{"used_percent":%d,"resets_at":%d},"secondary":{"used_percent":32,"resets_at":%d}}}`, used, reset.Unix(), reset.AddDate(0, 0, 6).Unix())
	}
	const empty = `{"type":"token_count","rate_limits":{"limit_id":"premium","primary":null,"secondary":null}}`
	done := func(msg string) string {
		return `{"type":"task_complete","error":{"message":"You’ve hit your usage limit. ` + msg + `","codex_error_info":"usage_limit_exceeded"}}`
	}
	const hour = "visit https://chatgpt.com/settings/usage to purchase more credits or try again at 4:18 PM."
	for _, c := range []struct {
		name    string
		records []string
		now     time.Time
		limited bool
		resets  time.Time
		kind    string
	}{
		{"full window, then empty", []string{window(100), empty, done(hour)}, at, true, reset, "primary"},
		{"refused below 100%", []string{window(55), empty, done(hour)}, at, true, reset, "primary"},
		{"window out of the tail", []string{empty, done(hour)}, at, true, reset.Truncate(time.Minute).Add(time.Minute), ""},
		{"error event", []string{`{"type":"error","message":"try again at 4:18 PM.","codex_error_info":"usage_limit_exceeded"}`}, at, true, reset.Truncate(time.Minute).Add(time.Minute), ""},
		{"tomorrow", []string{done("try again at 1:05 AM.")}, at, true, time.Date(2026, 12, 29, 1, 6, 0, 0, time.Local), ""},
		{"with a date", []string{done("try again at Jan 3rd, 2027 4:18 PM.")}, at, true, time.Date(2027, 1, 3, 16, 19, 0, 0, time.Local), ""},
		{"no hour", []string{done("")}, at.Add(59 * time.Minute), true, time.Time{}, ""},
		{"no hour, later", []string{done("")}, at.Add(61 * time.Minute), false, time.Time{}, ""},
		{"after the reset", []string{window(100), empty, done(hour)}, reset.Add(time.Second), false, time.Time{}, ""},
		{"usage again", []string{window(100), empty, done(hour), window(3)}, at, false, time.Time{}, ""},
		{"another error", []string{window(55), `{"type":"task_complete","error":{"message":"try again at 4:18 PM.","codex_error_info":"other"}}`}, at, false, time.Time{}, ""},
	} {
		path := filepath.Join(t.TempDir(), "r.jsonl")
		var s string
		for _, p := range c.records {
			s += fmt.Sprintf("{\"timestamp\":%q,\"type\":\"event_msg\",\"payload\":%s}\n", at.UTC().Format(time.RFC3339Nano), p)
		}
		must(t, os.WriteFile(path, []byte(s), 0600))
		o := Options{}
		o.defaults()
		a := codexAgent(o, Session{SessionID: "codex-0123456789", Transcript: path, Cwd: "/w"}, c.now)
		if a.Limited != c.limited || a.LimitType != c.kind || (a.LimitResets != nil) != !c.resets.IsZero() || (a.LimitResets != nil && !a.LimitResets.Equal(c.resets)) {
			t.Errorf("%s: limited %v %v %q", c.name, a.Limited, a.LimitResets, a.LimitType)
		}
	}
}

func TestOpenCodeRefused(t *testing.T) {
	at := time.UnixMilli(1798468555923)
	reset := at.Add(4435 * time.Second)
	for i, c := range []struct {
		name, kind, model, outcome string
		retry                      int
		now                        time.Time
		limited, hour              bool
	}{
		{"free", "provider.free-limit", "free", "failed", 4435000, at.Add(time.Minute), true, true},
		{"go", "provider.go-limit", "free", "failed", 4435000, at.Add(time.Minute), true, true},
		{"after the reset", "provider.free-limit", "free", "failed", 4435000, reset, false, false},
		{"no hour", "provider.quota", "free", "failed", 0, at.Add(time.Minute), true, false},
		{"another model since", "provider.free-limit", "paid", "failed", 4435000, at.Add(time.Minute), false, false},
		{"another error", "provider.auth", "free", "failed", 0, at.Add(time.Minute), false, false},
		{"answered since", "provider.free-limit", "free", "succeeded", 4435000, at.Add(time.Minute), false, false},
	} {
		id := fmt.Sprintf("ses_refused%d", i)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/session/active":
				fmt.Fprint(w, `{"data":{}}`)
			case "/api/session/" + id:
				fmt.Fprintf(w, `{"data":{"outcome":%q,"model":{"id":%q,"providerID":"opencode"},"time":{"idle":%d}}}`, c.outcome, c.model, at.UnixMilli())
			case "/api/session/" + id + "/message":
				e := fmt.Sprintf(`{"type":%q,"message":"m","status":429,"retryAfterMs":%d}`, c.kind, c.retry)
				fmt.Fprintf(w, `{"data":[{"type":"idle","time":{"created":%d},"error":%s},{"type":"assistant","time":{"created":%d},"error":%s,"model":{"id":"free","providerID":"opencode"}}]}`, at.UnixMilli(), e, at.UnixMilli(), e)
			}
		}))
		dir := t.TempDir()
		must(t, os.WriteFile(filepath.Join(dir, "service.json"), []byte(`{"url":"`+srv.URL+`","password":"pw"}`), 0600))
		o := Options{OpenCodeDir: dir}
		o.defaults()
		for range 2 { // the second time from memory
			a := opencodeAgent(o, Session{SessionID: id, Cwd: "/w"}, c.now)
			if a.Limited != c.limited || (a.LimitResets != nil) != c.hour || (c.hour && !a.LimitResets.Equal(reset)) {
				t.Errorf("%s: limited %v %v", c.name, a.Limited, a.LimitResets)
			}
		}
		srv.Close()
	}
}
