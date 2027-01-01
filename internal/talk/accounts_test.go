package talk

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/account"
)

func TestAccountRoutes(t *testing.T) {
	const a, b = "aaaaaaaa-1111-2222-3333-444444444444", "bbbbbbbb-1111-2222-3333-444444444444"
	home := t.TempDir()
	who := func(u string) string {
		return `{"oauthAccount":{"accountUuid":"` + u + `","emailAddress":"x@example.org"}}`
	}
	write(t, home+"/.claude.json", who(b))
	write(t, home+"/.claude/.credentials.json", `{"claudeAiOauth":{"refreshToken":"tok-b"}}`)
	write(t, home+"/.ccs/instances/pro1/.claude.json", who(a))
	write(t, home+"/.ccs/instances/pro1/.credentials.json", `{"claudeAiOauth":{"refreshToken":"tok-a"}}`)
	tok := filepath.Join(home, "talk.token")
	st := &account.Store{Home: home, StateDir: home + "/state", Wait: time.Second}
	gate := make(chan error)
	s := &Service{TokenPath: tok, Accounts: st, AccountNames: func() map[string]string { return map[string]string{"pro1": "In"} }}
	s.switcher.run = func(_ context.Context, ref string) error {
		if err := <-gate; err != nil {
			return err
		}
		_, _, err := st.Use(ref)
		return err
	}
	mux := http.NewServeMux()
	s.Register(mux)
	var seen string
	do := func(method, path, token, body string) (int, string) {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			r.Header.Set(Header, token)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		seen += w.Body.String()
		return w.Code, w.Body.String()
	}
	const good = "0123456789abcdef"
	const to = `{"to":"pro1"}`

	// Off without a token file, refused without the right token.
	if c, _ := do("GET", "/talk/accounts", good, ""); c != 404 {
		t.Errorf("no token file: %d", c)
	}
	write(t, tok, good)
	for _, bad := range []string{"", "wrong-wrong-wrong"} {
		if c, _ := do("GET", "/talk/accounts", bad, ""); c != 401 {
			t.Errorf("list with token %q: %d", bad, c)
		}
		if c, _ := do("POST", "/talk/accounts/use", bad, to); c != 401 {
			t.Errorf("use with token %q: %d", bad, c)
		}
	}
	if s.switcher.last != nil {
		t.Fatal("a refused request started a switch")
	}

	list := func() (r accountsReply) {
		t.Helper()
		c, body := do("GET", "/talk/accounts", good, "")
		if c != 200 || json.Unmarshal([]byte(body), &r) != nil {
			t.Fatalf("%d %s", c, body)
		}
		return r
	}
	active := func(r accountsReply) string {
		for _, x := range r.Accounts {
			if x.Active {
				return x.Ref()
			}
		}
		return ""
	}
	if r := list(); active(r) != account.ID(b) || len(r.Accounts) != 2 || r.Names["pro1"] != "In" || r.Switch != nil {
		t.Fatalf("%+v", r)
	}
	for body, want := range map[string]int{`{"to":"--help"}`: 404, `{"to":"../x"}`: 404, `{}`: 400, `x`: 400} {
		if c, _ := do("POST", "/talk/accounts/use", good, body); c != want {
			t.Errorf("%s: %d, want %d", body, c, want)
		}
	}
	over := func() Switching {
		t.Helper()
		for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
			if r := list(); r.Switch != nil && !r.Switch.Running {
				return *r.Switch
			}
		}
		t.Fatal("still running")
		return Switching{}
	}
	if c, body := do("POST", "/talk/accounts/use", good, to); c != 202 {
		t.Fatalf("%d %s", c, body)
	}
	if r := list(); r.Switch == nil || !r.Switch.Running || r.Switch.To != "pro1" {
		t.Fatalf("under way: %+v", r.Switch)
	}
	if c, _ := do("POST", "/talk/accounts/use", good, to); c != 409 {
		t.Errorf("second one at once: %d", c)
	}
	gate <- account.Busy
	if x := over(); x.Error != "busy" || active(list()) != account.ID(b) {
		t.Errorf("failure: %+v", x)
	}
	do("POST", "/talk/accounts/use", good, to)
	gate <- nil
	if x := over(); x.Error != "" || active(list()) != "pro1" {
		t.Errorf("success: %+v, active %s", x, active(list()))
	}
	for _, secret := range []string{a, b, "tok-", "@"} {
		if strings.Contains(seen, secret) {
			t.Errorf("%q in the answers", secret)
		}
	}
}

func TestSwitchReason(t *testing.T) {
	for out, want := range map[string]string{
		"clawd-office: login_needed\n":                   "login_needed",
		"clawd-office: busy":                             "busy",
		"Failed to connect to bus: No such file at /x\n": "failed",
		"": "failed",
	} {
		if err := switchReason(out); err.Error() != want || !errors.Is(err, account.Reason(want)) {
			t.Errorf("%q: %v", out, err)
		}
	}
	// Without the home, systemd would give it the real one of the user.
	bin := t.TempDir()
	write(t, bin+"/systemd-run", "#!/bin/sh\n")
	os.Chmod(bin+"/systemd-run", 0o755)
	t.Setenv("PATH", bin)
	t.Setenv("HOME", "/fake/home")
	if c := strings.Join(switchCommand("/bin/x", "pro1"), " "); !strings.HasPrefix(c, bin+"/systemd-run --user ") || !strings.Contains(c, " --setenv=HOME=/fake/home ") {
		t.Error(c)
	}
	if c := switchCommand("/bin/x", "pro1"); strings.Join(c[len(c)-4:], " ") != "/bin/x account use pro1" {
		t.Error(c)
	}
}
