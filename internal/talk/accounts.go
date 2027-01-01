package talk

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/tungsten-w/clawd-office/internal/account"
)

// The Claude account of this machine. The daemon only reads: a switch is the
// work of "clawd-office account use", run outside our sandbox.
//
//	GET  /talk/accounts      the accounts, their names, and how the last switch went
//	POST /talk/accounts/use  {"to": "<profile or id>"}: starts one (202)

// Switching is a switch from the page, under way or over.
type Switching struct {
	To      string    `json:"to"`
	Running bool      `json:"running,omitempty"`
	Error   string    `json:"error,omitempty"` // an account.Reason, or "failed"
	At      time.Time `json:"at"`
}

type switcher struct {
	mu   sync.Mutex
	last *Switching
	run  func(ctx context.Context, ref string) error // tests; default s.runSwitch
}

type accountsReply struct {
	Accounts []account.Account `json:"accounts"`
	Names    map[string]string `json:"names,omitempty"` // of agents.toml: profile or id -> name
	Switch   *Switching        `json:"switch,omitempty"`
}

// switchTime covers the waits for the locks (45 s, then twice 10 s).
const switchTime = 80 * time.Second

func (s *Service) accountStore() (account.Store, error) {
	if s.Accounts != nil {
		return *s.Accounts, nil
	}
	return account.Default()
}

func (s *Service) accounts(w http.ResponseWriter, r *http.Request) {
	st, err := s.accountStore()
	if err != nil {
		http.Error(w, "no home folder", http.StatusInternalServerError)
		return
	}
	// First how the switch went, then the accounts: never "done" with the
	// accounts of before.
	var rep accountsReply
	s.switcher.mu.Lock()
	if l := s.switcher.last; l != nil {
		c := *l
		rep.Switch = &c
	}
	s.switcher.mu.Unlock()
	rep.Accounts = st.List()
	if s.AccountNames != nil {
		rep.Names = s.AccountNames()
	}
	writeJSON(w, rep)
}

func (s *Service) useAccount(w http.ResponseWriter, r *http.Request) {
	var req struct {
		To string `json:"to"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&req) != nil || req.To == "" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	st, err := s.accountStore()
	if err != nil {
		http.Error(w, "no home folder", http.StatusInternalServerError)
		return
	}
	known := false // only a name we gave is ever put on a command line
	for _, a := range st.List() {
		known = known || a.Ref() == req.To
	}
	if !known {
		http.Error(w, string(account.NoProfile), http.StatusNotFound)
		return
	}

	sw := &s.switcher
	sw.mu.Lock()
	defer sw.mu.Unlock()
	if sw.last != nil && sw.last.Running {
		http.Error(w, "a switch is already under way", http.StatusConflict)
		return
	}
	run := sw.run
	if run == nil {
		run = runSwitch
	}
	sw.last = &Switching{To: req.To, Running: true, At: time.Now().UTC()}
	started := *sw.last
	go func() { // it goes on if the page closes
		ctx, cancel := context.WithTimeout(context.Background(), switchTime)
		defer cancel()
		err := run(ctx, req.To)
		done := Switching{To: req.To, At: time.Now().UTC()}
		if err != nil {
			done.Error = err.Error()
		}
		sw.mu.Lock()
		sw.last = &done
		sw.mu.Unlock()
		log.Printf("Claude account: switch to %s: %s", req.To, map[bool]string{true: "done", false: done.Error}[err == nil])
	}()
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	json.NewEncoder(w).Encode(started)
}

// runSwitch runs the subcommand outside our own service, whose sandbox has a
// read-only home. The error is an account.Reason or "failed": what a program
// prints is not for the page.
func runSwitch(ctx context.Context, ref string) error {
	self, err := os.Executable()
	if err != nil {
		return account.Reason("failed")
	}
	cmd := switchCommand(self, ref)
	out, err := exec.CommandContext(ctx, cmd[0], cmd[1:]...).CombinedOutput()
	if err == nil {
		return nil
	}
	return switchReason(string(out))
}

func switchCommand(self, ref string) []string {
	cmd := []string{self, "account", "use", ref}
	run, err := exec.LookPath("systemd-run")
	if err != nil {
		return cmd
	}
	out := []string{run, "--user", "--quiet", "--collect", "--wait", "--pipe"}
	// The same home as ours, whatever the one of systemd: the accounts that
	// move must be the ones we listed.
	for _, v := range []string{"HOME", "XDG_STATE_HOME"} {
		out = append(out, "--setenv="+v+"="+os.Getenv(v))
	}
	return append(append(out, "--"), cmd...)
}

func switchReason(out string) error {
	f := strings.Fields(out)
	if len(f) > 0 {
		for _, r := range account.Reasons {
			if f[len(f)-1] == string(r) {
				return r
			}
		}
	}
	return account.Reason("failed")
}
