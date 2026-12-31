// Package talk lets the web office read a session's conversation, see its
// tmux screen and type into it. Unlike /state it exposes prompts, replies and
// commands, so every route needs the shared token from
// ~/.config/clawd-office/talk.token (same file on every machine). Without
// that file the routes answer 404: the feature is off.
//
//	GET  /talk/check                    204 if the token is right
//	GET  /talk/titles                   what each session is about, by session id
//	GET  /talk/{sid}/conversation       last messages of the transcript
//	GET  /talk/{sid}/screen             text copy of its tmux pane
//	POST /talk/{sid}/send               {"text": "..."} or {"key": "Escape"}
//	POST /talk/{sid}/fire               ends the session, see fire.go
//	GET  /talk/former                   who left, their history, their way back: former.go
//	GET  /talk/move, …                   to another machine: move.go
//	GET  /talk/{sid}/term, POST /talk/{sid}/input   live terminal, see term.go
//	commands, files, upload, new                      see compose.go
//	GET  /talk/accounts, POST /talk/accounts/use      see accounts.go
package talk

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/tungsten-w/clawd-office/internal/account"
	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/codexrpc"
)

// Header carries the token, from the browser to the web server and on to the peer.
const Header = "X-Clawd-Token"

// DefaultTokenPath is ~/.config/clawd-office/talk.token.
func DefaultTokenPath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(dir, "clawd-office", "talk.token")
}

// ReadToken returns the token in path, "" if there is none (feature off).
// It is read on every request, so a new token applies without a restart.
func ReadToken(path string) string {
	if path == "" {
		return ""
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	t := strings.TrimSpace(string(b))
	if len(t) < 16 {
		return "" // too short to be a real secret: stay off
	}
	return t
}

// NewToken writes a random token to path (0600) unless one exists, and
// returns the token in use.
func NewToken(path string) (string, error) {
	if t := ReadToken(path); t != "" {
		return t, nil
	}
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return SetToken(path, hex.EncodeToString(b))
}

// SetToken writes token to path (0600).
func SetToken(path, token string) (string, error) {
	token = strings.TrimSpace(token)
	if len(token) < 16 {
		return "", errors.New("token too short (16 characters minimum)")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return "", err
	}
	return token, os.WriteFile(path, []byte(token+"\n"), 0o600)
}

// Authorized reports whether r carries the token. ok is false when the
// feature is off (no token file).
func Authorized(r *http.Request, tokenPath string) (authorized, ok bool) {
	want := ReadToken(tokenPath)
	if want == "" {
		return false, false
	}
	got := r.Header.Get(Header)
	return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1, true
}

// Service serves the /talk routes for the sessions of this machine.
type Service struct {
	Opts      claudestate.Options
	TokenPath string
	Tmux      string           // tmux binary, default "tmux"
	SocketDir string           // tmux sockets, default /tmp/tmux-<uid>
	Codex     *codexrpc.Client // app-server of this user, nil: Codex only through tmux

	// Models lists the models of OpenCode on this machine, nil: no choice.
	// known is false while it has not answered yet.
	Models func() (list []Model, known bool)

	bins sync.Map // agent -> its program, for the tests

	dirsMu sync.Mutex
	dirs   []string // see usedDirs
	dirsAt time.Time

	Accounts     *account.Store           // default: the one of this user
	AccountNames func() map[string]string // from agents.toml, may be nil
	switcher     switcher

	// Dismissed lists the members fired from the swarms, nil: none here.
	Dismissed func() []Dismissed
	former    formerBook

	typed atomic.Int64 // last keystroke (unix ns): live terminals speed up
}

var (
	sidRe  = regexp.MustCompile(`^[0-9A-Za-z_-]{8,64}$`)
	paneRe = regexp.MustCompile(`^%[0-9]+$`)
)

// Keys that can be sent on their own (tmux key names). Ctrl-C and friends
// are left out: Escape already interrupts Claude Code.
var keys = map[string]bool{
	"Enter": true, "Escape": true, "Up": true, "Down": true, "Left": true, "Right": true,
	"Tab": true, "BTab": true, "Space": true, "BSpace": true,
	"1": true, "2": true, "3": true, "4": true, "5": true, "y": true, "n": true,
}

// Register adds the /talk routes to mux.
func (s *Service) Register(mux *http.ServeMux) {
	mux.Handle("GET /talk/check", s.guard(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	mux.Handle("GET /talk/titles", s.guard(func(w http.ResponseWriter, r *http.Request) { writeJSON(w, claudestate.Titles(s.Opts)) }))
	mux.Handle("GET /talk/{sid}/conversation", s.guard(s.conversation))
	mux.Handle("GET /talk/{sid}/screen", s.guard(s.screen))
	mux.Handle("POST /talk/{sid}/send", s.guard(s.send))
	mux.Handle("POST /talk/{sid}/fire", s.guard(s.fire))
	mux.Handle("GET /talk/former", s.guard(s.formerList))
	mux.Handle("GET /talk/former/{sid}/history", s.guard(s.formerHistory))
	mux.Handle("POST /talk/former/{sid}/rehire", s.guard(s.rehire))
	s.registerMove(mux)
	mux.Handle("GET /talk/{sid}/commands", s.guard(s.commands))
	mux.Handle("GET /talk/{sid}/files", s.guard(s.files))
	mux.Handle("POST /talk/{sid}/upload", s.guard(s.upload))
	mux.Handle("GET /talk/new", s.guard(s.newInfo))
	mux.Handle("POST /talk/new", s.guard(s.newSession))
	mux.Handle("GET /talk/new/models", s.guard(s.models))
	mux.Handle("GET /talk/new/folder", s.guard(s.folder))
	mux.Handle("GET /talk/new/{name}/start", s.guard(s.startState))
	mux.Handle("POST /talk/new/{name}/start", s.guard(s.startAnswer))
	mux.Handle("GET /talk/accounts", s.guard(s.accounts))
	mux.Handle("POST /talk/accounts/use", s.guard(s.useAccount))
	mux.Handle("GET /talk/{sid}/term", s.guard(s.term))
	mux.Handle("POST /talk/{sid}/input", s.guard(s.input))
}

func (s *Service) guard(h http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		authorized, on := Authorized(r, s.TokenPath)
		if !on {
			http.Error(w, "talk disabled on this machine (no talk.token)", http.StatusNotFound)
			return
		}
		if !authorized {
			http.Error(w, "bad token", http.StatusUnauthorized)
			return
		}
		h(w, r)
	})
}

func (s *Service) session(w http.ResponseWriter, r *http.Request) (claudestate.Session, bool) {
	sid := r.PathValue("sid")
	if !sidRe.MatchString(sid) {
		http.Error(w, "bad session id", http.StatusBadRequest)
		return claudestate.Session{}, false
	}
	sess, ok := claudestate.FindSession(s.Opts, sid)
	if !ok {
		http.Error(w, "no such live session", http.StatusNotFound)
		return sess, false
	}
	return sess, true
}

func (s *Service) socketDir() string {
	if s.SocketDir != "" {
		return s.SocketDir
	}
	return filepath.Join(os.TempDir(), "tmux-"+strconv.Itoa(os.Getuid()))
}

// pane finds the tmux pane the session runs in: the pane whose shell is
// the Claude process or one of its ancestors, on any tmux server of this
// user. (The process environment is not read: it may hold secrets, and the
// systemd sandbox forbids it anyway.)
func (s *Service) pane(ctx context.Context, sess claudestate.Session) (socket, pane string, ok bool) {
	if sess.NoTerminal {
		return "", "", false
	}
	dir := s.socketDir()
	socks, _ := os.ReadDir(dir)
	owner := map[int][2]string{} // pane pid -> socket, pane id
	for _, e := range socks {
		if e.Type()&os.ModeSocket == 0 {
			continue
		}
		sock := filepath.Join(dir, e.Name())
		out, err := s.tmux(ctx, sock, "", "list-panes", "-a", "-F", "#{pane_id} #{pane_pid}")
		if err != nil {
			continue // stale socket, no server
		}
		for _, line := range strings.Split(string(out), "\n") {
			id, p, _ := strings.Cut(strings.TrimSpace(line), " ")
			if n, err := strconv.Atoi(p); err == nil && paneRe.MatchString(id) {
				owner[n] = [2]string{sock, id}
			}
		}
	}
	for pid, hops := sess.PID, 0; pid > 1 && hops < 16; pid, hops = claudestate.ParentPID(s.Opts, pid), hops+1 {
		if o, found := owner[pid]; found {
			return o[0], o[1], true
		}
	}
	return "", "", false
}

func (s *Service) tmux(ctx context.Context, socket string, stdin string, args ...string) ([]byte, error) {
	bin := s.Tmux
	if bin == "" {
		bin = "tmux"
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, append([]string{"-S", socket}, args...)...)
	if stdin != "" {
		cmd.Stdin = strings.NewReader(stdin)
	}
	out, err := cmd.Output()
	if ee := (*exec.ExitError)(nil); errors.As(err, &ee) && len(ee.Stderr) > 0 {
		err = errors.New(strings.TrimSpace(string(ee.Stderr)))
	}
	return out, err
}

type convReply struct {
	Messages []claudestate.Message `json:"messages"`
	Tmux     bool                  `json:"tmux"` // can be typed into
	// Input is how the session can be written to: "tmux" (text and keys),
	// "codex" (text and Escape, through the Codex app-server) or "".
	Input string `json:"input"`
	Mode  string `json:"mode,omitempty"` // permission mode, Claude in tmux only
	// Audio is whether a Codex hears a recording: "yes", or "no" when its
	// model does not take sound. Empty for the others.
	Audio string `json:"audio,omitempty"`
}

func (s *Service) conversation(w http.ResponseWriter, r *http.Request) {
	// A subagent can only be read; the other routes do not know it.
	if path, ok := claudestate.FindSubagent(s.Opts, r.PathValue("sid")); ok {
		ms := claudestate.Conversation(path, 1<<20, 160)
		if ms == nil {
			ms = []claudestate.Message{}
		}
		writeJSON(w, convReply{Messages: ms})
		return
	}
	sess, ok := s.session(w, r)
	if !ok {
		return
	}
	rep := convReply{Messages: []claudestate.Message{}}
	if sess.Provider == "opencode" {
		if ms := claudestate.OpenCodeConversation(s.Opts, sess.SessionID, 160); ms != nil {
			rep.Messages = ms
		}
	} else if sess.Transcript != "" {
		if ms := claudestate.Conversation(sess.Transcript, 1<<20, 160); ms != nil {
			rep.Messages = ms
		}
	}
	socket, pane, inTmux := s.pane(r.Context(), sess)
	if rep.Tmux = inTmux; inTmux {
		rep.Input = "tmux"
		if sess.IsClaude() {
			rep.Mode, _ = s.mode(r.Context(), socket, pane)
		}
	} else if id := s.codexThread(sess); id != "" && s.Codex.Loaded(r.Context(), id) {
		rep.Input = "codex"
	}
	if isCodex(sess) && rep.Input != "" {
		rep.Audio = claudestate.CodexHears(s.Opts, sess.Transcript)
	}
	writeJSON(w, rep)
}

func (s *Service) screen(w http.ResponseWriter, r *http.Request) {
	sess, ok := s.session(w, r)
	if !ok {
		return
	}
	socket, pane, ok := s.pane(r.Context(), sess)
	if !ok {
		http.Error(w, "this session is not running in tmux", http.StatusConflict)
		return
	}
	out, err := s.tmux(r.Context(), socket, "", "capture-pane", "-p", "-J", "-t", pane)
	if err != nil {
		http.Error(w, "tmux: "+err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]string{"screen": strings.TrimRight(string(out), "\n ")})
}

type sendReq struct {
	Text string `json:"text"`
	Key  string `json:"key"`
	Mode string `json:"mode"`
}

func (s *Service) send(w http.ResponseWriter, r *http.Request) {
	sess, ok := s.session(w, r)
	if !ok {
		return
	}
	var req sendReq
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	socket, pane, ok := s.pane(r.Context(), sess)
	if ok && isCodex(sess) {
		if _, sounds := s.splitFiles(req.Text, isAudio); sounds != nil {
			// The app-server takes the sound itself. Without it, a tool does.
			if id := s.codexThread(sess); id != "" && s.Codex.Loaded(r.Context(), id) {
				ok = false
			} else {
				req.Text = s.askToListen(req.Text)
			}
		}
	}
	if !ok {
		if id := s.codexThread(sess); id != "" {
			s.sendCodex(w, r, id, req)
			return
		}
		http.Error(w, "this session is not running in tmux", http.StatusConflict)
		return
	}
	ctx := r.Context()
	var err error
	switch {
	case req.Key != "":
		if !keys[req.Key] {
			http.Error(w, "key not allowed", http.StatusBadRequest)
			return
		}
		_, err = s.tmux(ctx, socket, "", "send-keys", "-t", pane, req.Key)
	case req.Mode != "":
		if err = s.setMode(ctx, socket, pane, req.Mode); errors.Is(err, errNoMode) {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
	case strings.TrimSpace(req.Text) != "":
		// Paste (bracketed, so newlines stay inside the prompt), then Enter.
		text, images := req.Text, []string(nil)
		if takesImages(sess) {
			text, images = s.splitFiles(req.Text, isImage)
		}
		if err = s.paste(ctx, socket, pane, text); err == nil {
			err = s.pasteImages(ctx, socket, pane, images)
		}
		if err == nil {
			time.Sleep(150 * time.Millisecond)
			_, err = s.tmux(ctx, socket, "", "send-keys", "-t", pane, "Enter")
		}
	default:
		http.Error(w, "nothing to send", http.StatusBadRequest)
		return
	}
	if err != nil {
		http.Error(w, "tmux: "+err.Error(), http.StatusBadGateway)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// codexThread is the app-server thread of a Codex session, "" for others.
func (s *Service) codexThread(sess claudestate.Session) string {
	id, ok := strings.CutPrefix(sess.SessionID, "codex-")
	if !ok || s.Codex == nil {
		return ""
	}
	return id
}

// sendCodex writes to a Codex thread through the app-server its terminal is
// attached to. The thread is named by its id, so unlike an inferred terminal
// this can never reach another session. The thread keeps its own model,
// sandbox and approval settings.
func (s *Service) sendCodex(w http.ResponseWriter, r *http.Request, thread string, req sendReq) {
	var err error
	switch {
	case req.Key == "Escape":
		err = s.Codex.Interrupt(r.Context(), thread)
	case req.Key != "":
		http.Error(w, "only Escape can be sent to this Codex session", http.StatusBadRequest)
		return
	case strings.TrimSpace(req.Text) != "":
		text, files := s.splitFiles(req.Text, func(p string) bool { return isImage(p) || isAudio(p) })
		err = s.Codex.Send(r.Context(), thread, cleanText(text), files...)
	default:
		http.Error(w, "nothing to send", http.StatusBadRequest)
		return
	}
	switch {
	case errors.Is(err, codexrpc.ErrUnsure):
		http.Error(w, "codex: "+err.Error(), http.StatusBadGateway)
	case err != nil: // refused before anything was delivered
		http.Error(w, "codex: "+err.Error(), http.StatusConflict)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

// cleanText drops control characters (an ESC could end the bracketed paste
// early and turn the rest into keystrokes), keeping newlines and tabs.
func cleanText(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	return strings.Map(func(r rune) rune {
		if r == '\n' || r == '\t' || (r >= 0x20 && r != 0x7f && !(r >= 0x80 && r < 0xa0)) {
			return r
		}
		return -1
	}, strings.TrimRight(s, "\n"))
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
