package account

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

// Fake home, fake logins. The cases of tests/test-claude-account.sh (Noctalia
// plugin), then ours.

const far = 4102444800000

type home struct {
	t *testing.T
	Store
}

func (h home) write(path, s string) {
	h.t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		h.t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(s), 0o600); err != nil {
		h.t.Fatal(err)
	}
}

func aLogin(uuid, token string, ends int64) string {
	return fmt.Sprintf(`{"claudeAiOauth":{"accountUuid":%q,"accessToken":"at-%s","refreshToken":%q,"refreshTokenExpiresAt":%d}}`, uuid, token, token, ends)
}

func aConfig(uuid, keep string) string {
	return fmt.Sprintf(`{"zeta":1.50,"oauthAccount":{"accountUuid":%q,"emailAddress":"%s@example.org"},"keep":%q,"big":12345678901234567890}`, uuid, uuid, keep)
}

func (h home) inst(p, f string) string { return filepath.Join(h.instances(), p, f) }

// only: ~/.claude on B (login b1), no profile at all.
func only(t *testing.T) home {
	h := home{t, Store{Home: t.TempDir(), Wait: 100 * time.Millisecond}}
	h.write(h.creds(), strings.TrimSuffix(aLogin("B", "b1", far), "}")+`,"mcpOAuth":{"x":1}}`)
	h.write(h.config(), aConfig("B", "main"))
	return h
}

// setup adds pro1 = A (a1), pro2 = B (b2): the real setup.
func setup(t *testing.T) home {
	h := only(t)
	h.write(h.inst("pro1", ".credentials.json"), aLogin("A", "a1", far))
	h.write(h.inst("pro1", ".claude.json"), aConfig("A", "one"))
	h.write(h.inst("pro2", ".credentials.json"), aLogin("B", "b2", far))
	h.write(h.inst("pro2", ".claude.json"), aConfig("B", "two"))
	return h
}

func rt(path string) string {
	if r := readLogin(path).Refresh; r != "" {
		return r
	}
	return "none"
}

func (h home) files() (out []string) {
	filepath.WalkDir(h.Home, func(p string, d fs.DirEntry, err error) error {
		if err == nil {
			out = append(out, p)
		}
		return nil
	})
	return out
}

func (h home) tokens() string {
	var l []string
	for _, f := range h.files() {
		if r := rt(f); strings.HasSuffix(f, ".json") && r != "none" {
			l = append(l, r)
		}
	}
	sort.Strings(l)
	return strings.Join(l, " ")
}

func (h home) sum() string {
	var b strings.Builder
	for _, f := range h.files() {
		if c, err := os.ReadFile(f); err == nil && filepath.Base(f) != "logins.lock" {
			fmt.Fprintf(&b, "%s %x\n", f, sha256.Sum256(c))
		}
	}
	return b.String()
}

func (h home) use(ref string) {
	h.t.Helper()
	if _, moved, err := h.Use(ref); err != nil || !moved {
		h.t.Fatalf("use %s: moved %v, %v", ref, moved, err)
	}
}

func (h home) refused(ref string, want Reason) {
	h.t.Helper()
	before := h.sum()
	if _, _, err := h.Use(ref); err != want {
		h.t.Errorf("use %q: %v, want %v", ref, err, want)
	}
	if h.sum() != before {
		h.t.Errorf("use %q was refused but files changed", ref)
	}
	h.clean()
}

// clean: no lock or temporary file left.
func (h home) clean() {
	h.t.Helper()
	for _, f := range h.files() {
		b := filepath.Base(f)
		if strings.HasPrefix(b, ".claude-account") || strings.HasSuffix(b, ".lock") && b != "logins.lock" {
			h.t.Errorf("left behind: %s", f)
		}
	}
}

func eq(t *testing.T, what, got, want string) {
	t.Helper()
	if got != want {
		t.Errorf("%s: got %q, want %q", what, got, want)
	}
}

func (h home) log() string {
	b, _ := os.ReadFile(filepath.Join(h.claude(), "account-switches"))
	var out []string
	for _, l := range strings.Split(strings.TrimSpace(string(b)), "\n") {
		at, rest, _ := strings.Cut(l, " ")
		if _, err := time.Parse("2006-01-02T15:04:05", at); err != nil && l != "" {
			h.t.Errorf("bad time in %q", l)
		}
		out = append(out, rest)
	}
	return strings.Join(out, ",")
}

func TestSwitchAndBack(t *testing.T) {
	h := setup(t)
	h.use("pro1")
	_, id := identity(h.config())
	eq(t, "login and identity", rt(h.creds())+" "+id, "a1 A")
	conf, _ := os.ReadFile(h.config())
	for _, keep := range []string{`"zeta": 1.50`, `"keep": "main"`, `"big": 12345678901234567890`} {
		if !strings.Contains(string(conf), keep) {
			t.Errorf(".claude.json lost %s: %s", keep, conf)
		}
	}
	if !(strings.Index(string(conf), "zeta") < strings.Index(string(conf), "oauthAccount") && strings.Index(string(conf), "oauthAccount") < strings.Index(string(conf), "keep")) {
		t.Errorf("keys moved: %s", conf)
	}
	o, _ := readObject(h.creds())
	eq(t, "MCP logins", string(o.vals["mcpOAuth"]), "{\n    \"x\": 1\n  }")
	eq(t, "leaving login", rt(h.reserve("B"))+" "+rt(h.inst("pro2", ".credentials.json")), "b1 b2")
	if r, _ := readObject(h.reserve("B")); len(r.keys) != 2 || r.vals["mcpOAuth"] != nil {
		t.Errorf("reserve holds %v", r.keys)
	}
	eq(t, "every login once", h.tokens(), "a1 b1 b2")
	for _, f := range []string{h.creds(), h.config(), h.reserve("B")} {
		if st, err := os.Stat(f); err != nil || st.Mode().Perm() != 0o600 {
			t.Errorf("%s: %v %v", f, st.Mode(), err)
		}
	}
	h.clean()

	h.write(h.creds(), aLogin("A", "a1-renewed", far))
	h.use("pro2")
	eq(t, "the renewed login goes home", rt(h.creds())+" "+rt(h.inst("pro1", ".credentials.json")), "b1 a1-renewed")
	eq(t, "still once", h.tokens(), "a1-renewed b1 b2")
	eq(t, "log", h.log(), "switch A B,switch B A")
	if _, moved, err := h.Use("pro2"); moved || err != nil {
		t.Errorf("already there: %v %v", moved, err)
	}
	eq(t, "log after nothing", h.log(), "switch A B,switch B A")
	h.clean()
}

func TestRefusalsLeaveEverything(t *testing.T) {
	h := setup(t)
	h.write(h.inst("pro1", ".credentials.json"), aLogin("A", "a1", 1000))
	h.refused("pro1", LoginNeeded)
	h.refused("nope", NoProfile)
	for _, bad := range []string{"../x", "", ".", "a/b"} {
		h.refused(bad, Usage)
	}
	// A login of somebody else in the profile is not the one asked for.
	h.write(h.inst("pro1", ".credentials.json"), aLogin("C", "c1", far))
	h.refused("pro1", LoginNeeded)

	h.write(h.inst("pro1", ".credentials.json"), aLogin("A", "a1", far))
	h.write(h.config(), "{ broken")
	h.refused("pro1", WriteFailed)
	// Nobody knows whose login is in ~/.claude: it must not be lost.
	h.write(h.config(), "{}")
	h.write(h.creds(), `{"claudeAiOauth":{"refreshToken":"x1"}}`)
	h.refused("pro1", Unknown)
}

// The lock of somebody else is waited for and never removed, even an old one.
func TestLocksOfOthers(t *testing.T) {
	for _, which := range []string{".claude.lock", ".claude.json.lock"} {
		h := setup(t)
		lock := filepath.Join(h.Home, which)
		if err := os.Mkdir(lock, 0o755); err != nil {
			t.Fatal(err)
		}
		os.Chtimes(lock, time.Now().Add(-time.Hour), time.Now().Add(-time.Hour))
		before := h.sum()
		if _, _, err := h.Use("pro1"); err != Busy {
			t.Errorf("%s: %v", which, err)
		}
		if h.sum() != before {
			t.Error("files changed")
		}
		if _, err := os.Stat(lock); err != nil {
			t.Errorf("%s was removed", which)
		}
		os.Remove(lock)
		h.clean()
		h.use("pro1") // and works once it is free
	}

	// The plugin renewing a login.
	h := setup(t)
	os.MkdirAll(filepath.Join(h.state(), "logins"), 0o700)
	l, err := h.lock()
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := h.Use("pro1"); err != Busy {
		t.Errorf("logins.lock held: %v", err)
	}
	// Ours was taken for abandoned and made again by another program.
	stolen := l.dirs[0].path
	os.Rename(stolen, stolen+".old") // keeps its inode, so the new one differs
	os.Mkdir(stolen, 0o755)
	l.release()
	if _, err := os.Stat(stolen); err != nil {
		t.Error("removed a lock that was no longer ours")
	}
	if _, err := os.Stat(h.config() + ".lock"); err == nil {
		t.Error("kept our own lock")
	}
}

func TestSignedOut(t *testing.T) {
	h := setup(t)
	os.Remove(h.creds())
	h.use("pro1")
	eq(t, "brought in", rt(h.creds())+" | "+h.tokens(), "a1 | a1 b2")
	eq(t, "log", h.log(), "switch A -")
}

// Machines never set up for this have only W in ~/.claude, no profile. Connecting
// In must be enough to go there and back.
func TestBackWithoutProfile(t *testing.T) {
	h := only(t)
	if l := h.List(); len(l) != 1 || !l[0].Active || !l[0].Ready || l[0].Profile != "" || l[0].ID != ID("B") {
		t.Fatalf("list: %+v", l)
	}
	h.write(h.inst("pro1", ".credentials.json"), aLogin("A", "a1", far))
	h.write(h.inst("pro1", ".claude.json"), aConfig("A", "one"))
	h.use("pro1")
	_, kept := identity(h.reserve("B"))
	eq(t, "identity in the reserve", kept, "B")
	h.use(ID("B"))
	raw, id := identity(h.config())
	eq(t, "back", rt(h.creds())+" "+id, "b1 B")
	if !strings.Contains(string(raw), "B@example.org") {
		t.Errorf("identity not whole: %s", raw)
	}
	eq(t, "every login once", h.tokens(), "a1 b1")
	if _, err := os.Stat(h.reserve("B")); err == nil {
		t.Error("a copy stayed in the reserve")
	}
	h.use("pro1")
	h.use(ID("B")) // and again
	eq(t, "every login once", h.tokens(), "a1 b1")
	h.clean()
}

func TestParkInItsProfile(t *testing.T) {
	h := setup(t)
	os.Remove(h.inst("pro2", ".credentials.json"))
	h.use("pro1")
	eq(t, "home", rt(h.inst("pro2", ".credentials.json")), "b1")
	// A profile synced from another machine must not get a login.
	h = setup(t)
	os.Remove(h.inst("pro2", ".credentials.json"))
	h.write(h.inst("pro2", ".account"), "B")
	h.use("pro1")
	eq(t, "synced", rt(h.inst("pro2", ".credentials.json"))+" "+rt(h.reserve("B")), "none b1")
}

// The second write fails: the first one is undone, no login is lost.
func TestRollback(t *testing.T) {
	h := setup(t)
	was, _ := os.ReadFile(h.config())
	// ~/.claude cannot be written, its files can still be read.
	os.Chmod(h.claude(), 0o500)
	defer os.Chmod(h.claude(), 0o700)
	if f, err := os.Create(filepath.Join(h.claude(), "x")); err == nil {
		f.Close()
		t.Skip("running as root")
	}
	if _, _, err := h.Use("pro1"); err != WriteFailed {
		t.Fatal(err)
	}
	now, _ := os.ReadFile(h.config())
	eq(t, "identity", string(now), string(was))
	eq(t, "logins", rt(h.creds())+" "+rt(h.inst("pro1", ".credentials.json")), "b1 a1")
	h.clean()
}

func TestTwoAtOnce(t *testing.T) {
	h := setup(t)
	h.Wait = 40 * time.Second // a slow disk, eight in line
	var wg sync.WaitGroup
	for i := range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, _, err := h.Use([]string{"pro1", "pro2"}[i%2]); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	eq(t, "every login once", h.tokens(), "a1 b1 b2")
	h.clean()
}

func TestListIsDiscreet(t *testing.T) {
	const uuid = "0f1e2d3c-aaaa-bbbb-cccc-1234567890ab"
	h := setup(t)
	h.write(h.inst("new", "settings.json"), "{}")
	h.write(h.inst("me@example.org", ".claude.json"), aConfig(uuid, ""))
	h.write(h.inst("me@example.org", ".credentials.json"), aLogin(uuid, "u1", 1000))
	l := h.List()
	b, _ := json.Marshal(l)
	for _, secret := range []string{uuid, "@", "at-", "oken"} {
		if strings.Contains(string(b), secret) {
			t.Errorf("%q in %s", secret, b)
		}
	}
	want := map[string]Account{
		ID("A"):  {ID: ID("A"), Profile: "pro1", Ready: true},
		ID("B"):  {ID: ID("B"), Profile: "pro2", Ready: true, Active: true},
		ID(uuid): {ID: ID(uuid)},
		"":       {Profile: "new"}, // never logged in
	}
	if len(l) != len(want) {
		t.Fatalf("%+v", l)
	}
	for _, a := range l {
		if a != want[a.ID] {
			t.Errorf("got %+v, want %+v", a, want[a.ID])
		}
	}
	h.refused("new", NoProfile)
}
