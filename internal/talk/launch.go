package talk

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// A session that was just started is not registered by Claude Code while it
// asks whether its folder can be trusted: the office cannot see it, and
// nobody answers. These routes follow it by the name of its tmux session.
//
//	GET  /talk/new/{name}/start   how it is doing: Starting
//	POST /talk/new/{name}/start   {"trust": true} or {"trust": false}, the
//	                              answer of the user; false closes it

// Starting is a session on its way.
type Starting struct {
	Tmux   string `json:"tmux"`
	Cwd    string `json:"cwd,omitempty"`
	State  string `json:"state"` // "trust", "starting", "ready" or "gone"
	Screen string `json:"screen,omitempty"`
}

var (
	startRe = regexp.MustCompile(`^claude-[0-9a-f]{4,8}$`)
	yesRe   = regexp.MustCompile(`^(❯ *)?(\d+\. *)?Yes, (I trust|proceed)`)
)

// trustAsked reads the trust question of Claude Code on a screen: is it
// there, and is the answer yes the selected one?
func trustAsked(screen string) (asked, yes bool) {
	low := strings.ToLower(screen)
	if !strings.Contains(low, "trust") || !strings.Contains(low, "enter to confirm") {
		return false, false
	}
	for _, l := range strings.Split(screen, "\n") {
		if l = strings.Trim(l, " │"); yesRe.MatchString(l) {
			return true, strings.HasPrefix(l, "❯")
		}
	}
	return false, false
}

// starting finds the session on any tmux server of this user.
func (s *Service) starting(ctx context.Context, name string) (st Starting, socket, pane string) {
	st = Starting{Tmux: name, State: "gone"}
	dir := s.socketDir()
	socks, _ := os.ReadDir(dir)
	for _, e := range socks {
		if e.Type()&os.ModeSocket == 0 {
			continue
		}
		sock := filepath.Join(dir, e.Name())
		out, err := s.tmux(ctx, sock, "", "list-panes", "-s", "-t", "="+name, "-F", "#{pane_id} #{pane_pid} #{pane_current_path}")
		if err != nil {
			continue
		}
		line, _, _ := strings.Cut(string(out), "\n")
		f := strings.SplitN(line, " ", 3)
		if len(f) != 3 || !paneRe.MatchString(f[0]) {
			continue
		}
		st.Cwd, st.State = f[2], "starting"
		if _, err := os.Stat(filepath.Join(s.Opts.ClaudeHome(), "sessions", f[1]+".json")); err == nil {
			st.State = "ready" // registered: a real session, never answered here
			return st, sock, f[0]
		}
		if scr, err := s.tmux(ctx, sock, "", "capture-pane", "-p", "-t", f[0]); err == nil {
			st.Screen = strings.TrimSpace(string(scr))
			if asked, _ := trustAsked(st.Screen); asked {
				st.State = "trust"
			}
		}
		return st, sock, f[0]
	}
	return st, "", ""
}

// waiting lists the sessions started from here that wait for the answer.
func (s *Service) waiting(ctx context.Context) []Starting {
	out := []Starting{}
	dir := s.socketDir()
	socks, _ := os.ReadDir(dir)
	for _, e := range socks {
		if e.Type()&os.ModeSocket == 0 {
			continue
		}
		names, err := s.tmux(ctx, filepath.Join(dir, e.Name()), "", "list-sessions", "-F", "#{session_name}")
		if err != nil {
			continue
		}
		for _, n := range strings.Fields(string(names)) {
			if startRe.MatchString(n) {
				if st, _, _ := s.starting(ctx, n); st.State == "trust" {
					out = append(out, st)
				}
			}
		}
	}
	return out
}

func (s *Service) startState(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !startRe.MatchString(name) {
		http.Error(w, "bad session name", http.StatusBadRequest)
		return
	}
	st, _, _ := s.starting(r.Context(), name)
	writeJSON(w, st)
}

func (s *Service) startAnswer(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	var req struct{ Trust *bool }
	if !startRe.MatchString(name) || json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&req) != nil || req.Trust == nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	// Only while the question is on the screen: a key sent later would land
	// in the conversation, and a session at work must never be closed here.
	st, sock, pane := s.starting(r.Context(), name)
	if st.State != "trust" {
		http.Error(w, "this session is not asking to trust its folder", http.StatusConflict)
		return
	}
	var err error
	if *req.Trust {
		err = s.trust(r.Context(), sock, pane)
	} else {
		_, err = s.tmux(r.Context(), sock, "", "kill-pane", "-t", pane)
	}
	if err != nil {
		http.Error(w, "tmux: "+err.Error(), http.StatusBadGateway)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// trust moves to the answer yes, checks that it is selected, then confirms.
func (s *Service) trust(ctx context.Context, sock, pane string) error {
	for range 12 {
		scr, err := s.tmux(ctx, sock, "", "capture-pane", "-p", "-t", pane)
		if err != nil {
			return err
		}
		asked, yes := trustAsked(string(scr))
		if !asked {
			return errors.New("the question is gone")
		}
		if yes {
			_, err = s.tmux(ctx, sock, "", "send-keys", "-t", pane, "Enter")
			return err
		}
		if _, err := s.tmux(ctx, sock, "", "send-keys", "-t", pane, "Down"); err != nil {
			return err
		}
		time.Sleep(200 * time.Millisecond)
	}
	return errors.New("the answer yes cannot be selected")
}
