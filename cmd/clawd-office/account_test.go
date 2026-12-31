package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/tungsten-w/clawd-office/internal/account"
)

// TestMain lets the test program play clawd-office itself.
func TestMain(m *testing.M) {
	if args := os.Getenv("TEST_CLAWD_ARGS"); args != "" {
		os.Args = append([]string{"clawd-office"}, strings.Fields(args)...)
		main()
		return
	}
	os.Exit(m.Run())
}

// The real subcommand, with a fake home and no program at all in the PATH:
// jq is not everywhere.
func TestAccountWithoutTools(t *testing.T) {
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
	const a, b = "aaaaaaaa-1111-2222-3333-444444444444", "bbbbbbbb-1111-2222-3333-444444444444"
	who := func(u string) string {
		return fmt.Sprintf(`{"oauthAccount":{"accountUuid":%q,"emailAddress":"x@example.org"}}`, u)
	}
	login := func(tok string) string { return fmt.Sprintf(`{"claudeAiOauth":{"refreshToken":%q}}`, tok) }
	put(".claude.json", who(b))
	put(".claude/.credentials.json", login("tok-b"))
	put(".ccs/instances/pro1/.claude.json", who(a))
	put(".ccs/instances/pro1/.credentials.json", login("tok-a"))
	put(".ccs/instances/pro3/settings.json", "{}")
	put(".config/clawd-office/agents.toml", "[accounts]\npro1 = \"In\"\n\""+account.ID(b)+"\" = \"W\"\n")

	var all string
	run := func(args string) (string, error) {
		cmd := exec.Command(os.Args[0])
		cmd.Env = []string{"HOME=" + home, "PATH=/nonexistent", "TEST_CLAWD_ARGS=" + args}
		out, err := cmd.CombinedOutput()
		all += string(out)
		return string(out), err
	}
	if out, err := run("account list"); err != nil || !strings.Contains(out, "* W ") || !strings.Contains(out, "  In ") ||
		!strings.Contains(out, "CLAUDE_CONFIG_DIR=~/.ccs/instances/pro3 claude auth login") {
		t.Fatalf("%v\n%s", err, out)
	}
	if out, err := run("account use pro1"); err != nil || out != "now pro1\n" {
		t.Fatalf("%v %s", err, out)
	}
	if out, err := run("account use " + account.ID(b)); err != nil || out != "now "+account.ID(b)+"\n" {
		t.Fatalf("back: %v %s", err, out)
	}
	if out, err := run("account use pro3"); err == nil || !strings.HasSuffix(out, "no_profile\n") {
		t.Fatalf("%v %s", err, out)
	}
	if out, err := run("account"); err == nil || !strings.HasSuffix(out, "usage\n") {
		t.Fatalf("%v %s", err, out)
	}
	for _, secret := range []string{a, b, "tok-", "@"} {
		if strings.Contains(all, secret) {
			t.Errorf("%q was printed:\n%s", secret, all)
		}
	}
}
