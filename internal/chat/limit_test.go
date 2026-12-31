package chat

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/account"
	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/mesh"
)

// A real session file, a real scan, a real switch: the message held by the
// limit of one account leaves with the other one.
func TestSwitchLiftsLimit(t *testing.T) {
	home := t.TempDir()
	put := func(p, s string) {
		p = filepath.Join(home, p)
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(s), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now()
	put(".claude.json", `{"oauthAccount":{"accountUuid":"B"}}`)
	put(".claude/.credentials.json", `{"claudeAiOauth":{"refreshToken":"b1"}}`)
	put(".ccs/instances/pro1/.claude.json", `{"oauthAccount":{"accountUuid":"A"}}`)
	put(".ccs/instances/pro1/.credentials.json", `{"claudeAiOauth":{"refreshToken":"a1"}}`)
	put(".claude/sessions/1.json", fmt.Sprintf(`{"pid":1,"sessionId":%q,"cwd":"/x","procStart":"7","status":"idle","statusUpdatedAt":%d}`, sid, now.UnixMilli()))
	put("proc/1/stat", "1 (claude) "+strings.Repeat("0 ", 19)+"7 0")
	put(".claude/projects/-x/"+sid+".jsonl", fmt.Sprintf(`{"type":"assistant","isApiErrorMessage":true,"error":"rate_limit","timestamp":%q,"quotaLimits":{"resetsAt":%d,"rateLimitType":"five_hour"},"message":{"content":[{"type":"text","text":"limit"}]}}`+"\n",
		now.Add(-time.Minute).UTC().Format(time.RFC3339), now.Add(3*time.Hour).Unix()))

	e := newEnv(t)
	look := func() claudestate.Agent {
		t.Helper()
		s, err := claudestate.Scan(claudestate.Options{ClaudeDir: home + "/.claude", ProcDir: home + "/proc", CodexDir: "-", OpenCodeDir: "-"}, time.Now())
		if err != nil || len(s.Agents) != 1 {
			t.Fatalf("%v %+v", err, s.Agents)
		}
		e.dir.set(func() { e.dir.agent = mesh.Agent{Agent: s.Agents[0]} })
		return s.Agents[0]
	}
	if !look().Limited {
		t.Fatal("not limited to begin with")
	}
	e.post("helium", "msg-00001", "go on")
	e.wait("helium", Queued, "limit")
	st := account.Store{Home: home, StateDir: home + "/state"}
	if _, _, err := st.Use("pro1"); err != nil {
		t.Fatal(err)
	}
	if look().Limited {
		t.Fatal("still limited with the other account")
	}
	e.wait("helium", Sent, "")
	if e.texts() != "go on" {
		t.Fatal(e.texts())
	}
	// Back on the account that reached it: the limit is still there.
	if _, _, err := st.Use(account.ID("B")); err != nil {
		t.Fatal(err)
	}
	if !look().Limited {
		t.Fatal("the limit of the first account was forgotten")
	}
}
