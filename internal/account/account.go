// Package account changes the Claude account a machine uses, without a new
// login. It is the Go version of claude-account, of the Noctalia plugin
// (github.com/tungsten-w/noctalia-claudecode), and shares its files: both can
// be used on the same machine.
//
// A login is MOVED, never copied: its refresh token changes at every renewal,
// so of two copies one soon dies. For the same reason a login never goes from
// one machine to another. The login that leaves ~/.claude goes back to the
// profile of its account when that one has none, else to the reserve. Only
// claudeAiOauth and oauthAccount change: MCP logins, settings and history stay.
package account

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// Reason is why a switch did not happen, in one word.
type Reason string

func (r Reason) Error() string { return string(r) }

const (
	Usage       Reason = "usage"
	Busy        Reason = "busy"         // somebody else holds a lock
	NoProfile   Reason = "no_profile"   // no such account on this machine
	LoginNeeded Reason = "login_needed" // no login of that account that still works
	WriteFailed Reason = "write_failed"
	Unknown     Reason = "unknown_account" // ~/.claude holds a login, nobody knows whose: it would be lost
)

// Reasons are all of them.
var Reasons = []Reason{Usage, Busy, NoProfile, LoginNeeded, WriteFailed, Unknown}

// Store is where the logins of one user are.
type Store struct {
	Home     string
	StateDir string        // default $XDG_STATE_HOME or ~/.local/state
	Wait     time.Duration // for the locks, default 45 s
}

// Default is the store of the user who runs us.
func Default() (Store, error) {
	home, err := os.UserHomeDir()
	return Store{Home: home, StateDir: os.Getenv("XDG_STATE_HOME")}, err
}

func (s Store) claude() string    { return filepath.Join(s.Home, ".claude") }
func (s Store) creds() string     { return filepath.Join(s.claude(), ".credentials.json") }
func (s Store) config() string    { return filepath.Join(s.Home, ".claude.json") }
func (s Store) instances() string { return filepath.Join(s.Home, ".ccs", "instances") }
func (s Store) state() string {
	d := s.StateDir
	if d == "" {
		d = filepath.Join(s.Home, ".local", "state")
	}
	return filepath.Join(d, "noctalia-claudecode")
}
func (s Store) reserve(uuid string) string {
	return filepath.Join(s.state(), "logins", uuid+".json")
}
func (s Store) wait() (all, step time.Duration) {
	if s.Wait > 0 {
		return s.Wait, max(s.Wait/50, time.Millisecond)
	}
	return 45 * time.Second, 200 * time.Millisecond
}

var notUUID = regexp.MustCompile(`[^A-Za-z0-9-]`)

// who is the account an oauthAccount object names, "" if none.
func who(identity json.RawMessage) string {
	var a struct {
		UUID string `json:"accountUuid"`
	}
	json.Unmarshal(identity, &a)
	return notUUID.ReplaceAllString(a.UUID, "")
}

// identity is the oauthAccount of a file.
func identity(path string) (raw json.RawMessage, uuid string) {
	o, err := readObject(path)
	if err != nil {
		return nil, ""
	}
	raw = o.vals["oauthAccount"]
	return raw, who(raw)
}

type login struct {
	raw     json.RawMessage
	Account string   `json:"accountUuid"`
	Refresh string   `json:"refreshToken"`
	Ends    *float64 `json:"refreshTokenExpiresAt"` // ms
}

func readLogin(path string) (l login) {
	o, err := readObject(path)
	if err != nil {
		return l
	}
	raw := o.vals["claudeAiOauth"]
	if json.Unmarshal(raw, &l) != nil {
		return login{}
	}
	l.raw, l.Account = raw, notUUID.ReplaceAllString(l.Account, "")
	return l
}

// alive: a login that can still be renewed.
func (l login) alive() bool {
	return l.Refresh != "" && (l.Ends == nil || *l.Ends > float64(time.Now().UnixMilli()))
}

// of: alive, and nothing says it is somebody else's.
func (l login) of(uuid string) bool {
	return l.alive() && (l.Account == "" || l.Account == uuid)
}

// current is the login in ~/.claude and its account.
func (s Store) current() (l login, uuid string) {
	if l = readLogin(s.creds()); l.raw == nil {
		return l, ""
	}
	if l.Account != "" {
		return l, l.Account
	}
	_, uuid = identity(s.config())
	return l, uuid
}

type profile struct {
	name, dir string
	identity  json.RawMessage
	uuid      string
	synced    bool // the usage of another machine, copied here by the plugin
}

func (p profile) creds() string { return filepath.Join(p.dir, ".credentials.json") }

func (s Store) profiles() (out []profile) {
	list, _ := os.ReadDir(s.instances())
	for _, e := range list {
		p := profile{name: e.Name(), dir: filepath.Join(s.instances(), e.Name())}
		if st, err := os.Stat(p.dir); err != nil || !st.IsDir() || strings.HasPrefix(p.name, ".") {
			continue
		}
		p.identity, p.uuid = identity(filepath.Join(p.dir, ".claude.json"))
		_, err := os.Stat(filepath.Join(p.dir, ".account"))
		p.synced = err == nil
		out = append(out, p)
	}
	return out
}

// Account is what may be said of one: no token, no e-mail, no full uuid.
type Account struct {
	ID      string `json:"id,omitempty"`      // short, the same on every machine; empty for a profile never logged in
	Profile string `json:"profile,omitempty"` // ~/.ccs/instances/<profile>, empty when it has none
	Active  bool   `json:"active,omitempty"`  // the one of ~/.claude
	Ready   bool   `json:"ready,omitempty"`   // its login works, or can be brought in
}

// Ref is how to name it to Use.
func (a Account) Ref() string {
	if a.Profile != "" {
		return a.Profile
	}
	return a.ID
}

// ID shortens an account so that it can be shown and compared, not found again.
func ID(uuid string) string {
	if uuid == "" {
		return ""
	}
	h := sha256.Sum256([]byte(uuid))
	return hex.EncodeToString(h[:4])
}

// A profile name goes in a command to paste, and to every page: a plain word,
// and not an e-mail.
var plainName = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$`)

// List gives the accounts this machine knows. It only reads.
func (s Store) List() []Account {
	out := []Account{}
	at := map[string]int{} // uuid -> place in out
	add := func(uuid string) *Account {
		i, ok := at[uuid]
		if !ok {
			i = len(out)
			at[uuid] = i
			out = append(out, Account{ID: ID(uuid)})
		}
		return &out[i]
	}
	for _, p := range s.profiles() {
		name := p.name
		if !plainName.MatchString(name) {
			name = ""
		}
		if p.uuid == "" {
			if name != "" && !p.synced {
				out = append(out, Account{Profile: name})
			}
			continue
		}
		ready := readLogin(p.creds()).of(p.uuid)
		if p.synced && !ready {
			continue
		}
		a := add(p.uuid)
		if a.Profile == "" {
			a.Profile = name
		}
		a.Ready = a.Ready || ready
	}
	kept, _ := filepath.Glob(s.reserve("*"))
	for _, f := range kept {
		uuid := strings.TrimSuffix(filepath.Base(f), ".json")
		_, known := at[uuid]
		if _, id := identity(f); id != uuid && !known {
			continue // a login, but not enough to say who we are with it
		}
		a := add(uuid)
		a.Ready = a.Ready || readLogin(f).of(uuid)
	}
	if l, uuid := s.current(); uuid != "" {
		a := add(uuid)
		a.Active = true
		a.Ready = a.Ready || l.of(uuid)
	}
	return out
}

// find tells which account a profile name or an ID means.
func (s Store) find(ref string) (p profile, err error) {
	if ref == "" || strings.Contains(ref, "/") || strings.HasPrefix(ref, ".") {
		return p, Usage
	}
	all := s.profiles()
	for _, p := range all {
		if p.name == ref {
			if p.uuid == "" {
				return p, NoProfile
			}
			return p, nil
		}
	}
	for _, p := range all {
		if p.uuid != "" && ID(p.uuid) == ref {
			return p, nil
		}
	}
	kept, _ := filepath.Glob(s.reserve("*"))
	for _, f := range kept {
		if raw, uuid := identity(f); uuid != "" && f == s.reserve(uuid) && ID(uuid) == ref {
			return profile{identity: raw, uuid: uuid}, nil
		}
	}
	if _, uuid := s.current(); uuid != "" && ID(uuid) == ref {
		raw, id := identity(s.config())
		if id != uuid {
			return p, NoProfile
		}
		return profile{identity: raw, uuid: uuid}, nil
	}
	return p, NoProfile
}

// Use makes ~/.claude use the account of a profile, or the one with that ID.
// It tells which one it is and whether something had to move. The error is a
// Reason, and then every login is where it was.
func (s Store) Use(ref string) (now Account, moved bool, err error) {
	if err := os.MkdirAll(filepath.Join(s.state(), "logins"), 0o700); err != nil {
		return now, false, WriteFailed
	}
	l, err := s.lock()
	if err != nil {
		return now, false, err
	}
	defer l.release()

	target, err := s.find(ref)
	if err != nil {
		return now, false, err
	}
	now = Account{ID: ID(target.uuid), Active: true, Ready: true}
	if plainName.MatchString(target.name) {
		now.Profile = target.name
	}
	old, oldID := s.current()
	if oldID == target.uuid && old.of(target.uuid) {
		return now, false, nil
	}

	from := []string{s.reserve(target.uuid)}
	if target.dir != "" {
		from = append(from, target.creds())
	}
	var source string
	var in login
	for _, f := range from {
		if in = readLogin(f); in.of(target.uuid) {
			source = f
			break
		}
	}
	if source == "" {
		return now, false, LoginNeeded
	}

	// Read all we are about to change before the first write.
	conf, confWas, err := readOrNew(s.config())
	if err != nil {
		return now, false, WriteFailed
	}
	creds, _, err := readOrNew(s.creds())
	if err != nil {
		return now, false, WriteFailed
	}

	// 1. Put the leaving login away. A crash from here on leaves a copy too
	// many, never none.
	if old.alive() {
		if oldID == "" {
			return now, false, Unknown
		}
		if err := s.park(old, oldID, conf.vals["oauthAccount"]); err != nil {
			return now, false, WriteFailed
		}
	}

	// 2. Bring the other one in.
	conf.set("oauthAccount", target.identity)
	if err := conf.save(s.config()); err != nil {
		return now, false, WriteFailed
	}
	creds.set("claudeAiOauth", in.raw)
	if err := creds.save(s.creds()); err != nil {
		if confWas == nil {
			os.Remove(s.config())
		} else {
			replace(s.config(), confWas)
		}
		return now, false, WriteFailed
	}
	os.Remove(source)

	// 3. From now on, the usage and its limits are the ones of the new account.
	if oldID == "" {
		oldID = "-"
	}
	if f, err := os.OpenFile(filepath.Join(s.claude(), "account-switches"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600); err == nil {
		fmt.Fprintf(f, "%s switch %s %s\n", time.Now().UTC().Format("2006-01-02T15:04:05"), target.uuid, oldID)
		f.Close()
	}
	return now, true, nil
}

func readOrNew(path string) (o *object, was []byte, err error) {
	was, err = os.ReadFile(path)
	if os.IsNotExist(err) {
		return newObject(), nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	o, err = parseObject(was)
	return o, was, err
}

// park puts a login back in the profile of its account when that one has
// none, else in the reserve. There, who it belongs to is kept next to it: an
// account without a profile must find its way back too.
func (s Store) park(l login, uuid string, ident json.RawMessage) error {
	o := newObject()
	o.set("claudeAiOauth", l.raw)
	for _, p := range s.profiles() {
		if p.uuid == uuid && !p.synced && !readLogin(p.creds()).of(uuid) {
			return o.save(p.creds())
		}
	}
	if who(ident) == uuid {
		o.set("oauthAccount", ident)
	} else if raw, id := identity(s.reserve(uuid)); id == uuid {
		o.set("oauthAccount", raw)
	}
	return o.save(s.reserve(uuid))
}
