package talk

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

const fireGrace = 4 * time.Second // to end by itself, before it is killed

// fire ends a session for good, also one that hangs. Its transcript stays,
// so it can be resumed later. The shell of its terminal is left alone.
func (s *Service) fire(w http.ResponseWriter, r *http.Request) {
	if _, ok := claudestate.FindSubagent(s.Opts, r.PathValue("sid")); ok {
		http.Error(w, "this subagent ends with the session that started it: fire that one", http.StatusConflict)
		return
	}
	sess, ok := s.session(w, r)
	if !ok {
		return
	}
	// These two work in a service that outlives their terminal.
	stopped := false
	if id := s.codexThread(sess); id != "" {
		stopped = s.Codex.Interrupt(r.Context(), id) == nil
	} else if sess.Provider == "opencode" {
		claudestate.InterruptOpenCode(s.Opts, sess.SessionID)
	}
	if id := s.codexThread(sess); id != "" && s.Codex.Loaded(r.Context(), id) {
		// The service of Codex runs it among others: it closes this one only.
		title := claudestate.Titles(s.Opts)[sess.SessionID]
		// Its terminals first: they would open it again at once.
		s.endCodexClients(id)
		if sess.Alone() && !s.isServer(sess.PID) {
			if err := s.end(sess); err != nil {
				http.Error(w, err.Error(), http.StatusBadGateway)
				return
			}
		}
		err := s.Codex.Close(r.Context(), id)
		if held := s.stillHeld(sess.SessionID); held {
			msg := "Codex still has this conversation open: a terminal may have opened it again, close it there"
			if err != nil {
				msg = "codex: " + err.Error()
			}
			http.Error(w, msg, http.StatusBadGateway)
			return
		} else if err != nil && len(claudestate.FilesOf(s.Opts, sess.SessionID)) == 0 {
			http.Error(w, "codex: "+err.Error(), http.StatusBadGateway) // left in the archive
			return
		}
		s.noteLeaving(sess.SessionID, func(l *leaving) { l.Fired, l.Title = time.Now(), title })
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if !sess.Alone() || s.isServer(sess.PID) {
		msg := "its program also runs other sessions, so it was not closed: close this one in its terminal"
		if stopped {
			msg = "its work is stopped, but " + msg
		}
		http.Error(w, msg, http.StatusConflict)
		return
	}
	title := claudestate.Titles(s.Opts)[sess.SessionID] // some names die with the session
	if err := s.end(sess); err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	s.noteLeaving(sess.SessionID, func(l *leaving) { l.Fired, l.Title = time.Now(), title })
	w.WriteHeader(http.StatusNoContent)
}

// stillHeld waits a little for Codex to let go of the file of a conversation.
func (s *Service) stillHeld(sid string) bool {
	for t := time.Now(); ; time.Sleep(200 * time.Millisecond) {
		p, ok := claudestate.FindPast(s.Opts, sid)
		if !ok || !p.Held {
			return false
		}
		if time.Since(t) > fireGrace {
			return true
		}
	}
}

// endCodexClients ends the terminals that show this thread. Only those whose
// command names it (codex resume ID): the others are guessed from their hour,
// and could show a neighbour.
func (s *Service) endCodexClients(thread string) {
	dirs, _ := os.ReadDir(s.procDir())
	for _, d := range dirs {
		pid, err := strconv.Atoi(d.Name())
		if err != nil || pid <= 1 {
			continue
		}
		comm, _ := os.ReadFile(filepath.Join(s.procDir(), d.Name(), "comm"))
		if strings.TrimSpace(string(comm)) != "codex" {
			continue
		}
		p, err := os.FindProcess(pid) // held before the check: the number may be used again
		if err != nil {
			continue
		}
		if claudestate.Resumes(s.procDir(), pid, thread) {
			s.stop(p, pid)
		}
		p.Release()
	}
}

// isServer recognizes the services shared by the sessions of a user.
func (s *Service) isServer(pid int) bool {
	b, _ := os.ReadFile(filepath.Join(s.procDir(), strconv.Itoa(pid), "cmdline"))
	args := strings.Split(string(b), "\x00")
	return slices.Contains(args, "app-server") || slices.Contains(args, "serve")
}

func (s *Service) procDir() string {
	if s.Opts.ProcDir != "" {
		return s.Opts.ProcDir
	}
	return "/proc"
}

func (s *Service) end(sess claudestate.Session) error {
	p, err := os.FindProcess(sess.PID) // a handle: the number may be used again
	if err != nil {
		return err
	}
	defer p.Release()
	if now, ok := claudestate.FindSession(s.Opts, sess.SessionID); !ok || now.PID != sess.PID {
		return nil // it left meanwhile
	}
	return s.stop(p, sess.PID)
}

func (s *Service) stop(p *os.Process, pid int) error {
	for _, sig := range []syscall.Signal{syscall.SIGTERM, syscall.SIGKILL} {
		if err := p.Signal(sig); errors.Is(err, os.ErrProcessDone) {
			return nil
		} else if err != nil {
			return err
		}
		for t := time.Now(); time.Since(t) < fireGrace; time.Sleep(50 * time.Millisecond) {
			if p.Signal(syscall.Signal(0)) != nil || s.zombie(pid) {
				return nil
			}
		}
	}
	return errors.New("it does not stop, even killed")
}

// zombie: it ended, its parent has not noticed yet.
func (s *Service) zombie(pid int) bool {
	b, _ := os.ReadFile(filepath.Join(s.procDir(), strconv.Itoa(pid), "stat"))
	f := strings.Fields(string(b[strings.LastIndexByte(string(b), ')')+1:]))
	return len(f) > 0 && (f[0] == "Z" || f[0] == "X")
}
