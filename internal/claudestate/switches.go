package claudestate

import (
	"os"
	"path/filepath"
	"strings"
	"time"
)

// A usage limit is the one of an account. ~/.claude/account-switches (written
// by "clawd-office account use" and by the Noctalia plugin) tells which one
// was in use when: "<UTC time> switch <new> <old>", "-" for signed out.
type accountSwitch struct {
	at       time.Time
	now, was string // account after, account before
}

func accountSwitches(claudeDir string) (out []accountSwitch) {
	b, _ := os.ReadFile(filepath.Join(claudeDir, "account-switches"))
	for _, l := range strings.Split(string(b), "\n") {
		f := strings.Fields(l)
		if len(f) != 4 || f[1] != "switch" {
			continue
		}
		if at, err := time.Parse("2006-01-02T15:04:05", f[0]); err == nil {
			out = append(out, accountSwitch{at, f[2], f[3]})
		}
	}
	return out
}

// An answer asked with the old account may come just after the switch (whose
// time is cut to the second). Taking a limit of the new one for it costs one
// message, which says so again; the other way round, hours of waiting.
const switchGrace = 3 * time.Second

// otherAccount: the limit reached at t is not the one of the account now in
// use. Back on the account that reached it, it counts again.
func otherAccount(sw []accountSwitch, t time.Time) bool {
	for _, s := range sw {
		if s.at.Add(switchGrace).After(t) { // the first one since
			return sw[len(sw)-1].now != s.was
		}
	}
	return false
}
