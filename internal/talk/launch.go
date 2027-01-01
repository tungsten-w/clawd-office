package talk

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/programs"
)

// Starting a session from the office, without anyone at the terminal:
//
//	GET  /talk/new                {"agents","dirs","waiting"}: what is installed, the
//	                              folders used before, the sessions still starting
//	GET  /talk/new/folder?path=   Folder: does it exist, what is in it, who trusts it
//	GET  /talk/new/models         {"models","known"}: what OpenCode can run on here
//	POST /talk/new                Launch -> {"session_id","tmux"}
//	GET  /talk/new/{name}/start   how the session is doing: Starting
//	POST /talk/new/{name}/start   {"trust":bool}, the answer to the trust question,
//	                              {"key":"Down"} for any other one, {"stop":true}
//
// The session runs in tmux, named after its agent. It is followed by that
// name until the office can see it: a program that asks something first, or
// fails, would otherwise be invisible.

// Launch is what to start.
type Launch struct {
	Agent  string `json:"agent"` // "claude" (default), "codex", "opencode", "qwen4", "unsensored" or "agy"
	Model  string `json:"model"` // for "opencode": the ID of a Model, "" lets it choose
	Cwd    string `json:"cwd"`
	Prompt string `json:"prompt"`
	Create bool   `json:"create"` // make the folder if it does not exist
	Trust  bool   `json:"trust"`  // the user trusts this folder: answer yes if asked
}

// Starting is a session on its way.
type Starting struct {
	Tmux   string `json:"tmux"`
	Agent  string `json:"agent"`
	Cwd    string `json:"cwd,omitempty"`
	State  string `json:"state"` // "trust", "starting", "ready", "failed" or "gone"
	Screen string `json:"screen,omitempty"`
	// SessionID is known once ready.
	SessionID string `json:"session_id,omitempty"`
}

// Model is one that OpenCode can run on.
type Model struct {
	ID      string `json:"id"` // "opencode/big-pickle"
	Name    string `json:"name"`
	Free    bool   `json:"free,omitempty"`
	Context int    `json:"context,omitempty"` // tokens
	Brain   string `json:"brain,omitempty"`   // its character, see claudestate.BrainOf
}

// Folder describes a folder of this machine.
type Folder struct {
	Path    string          `json:"path"`
	Exists  bool            `json:"exists"`
	Dirs    []string        `json:"dirs"`    // its folders
	Trusted map[string]bool `json:"trusted"` // agent -> will not ask
}

// Program is an agent that can be started here.
type Program struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	OK   bool   `json:"ok"` // installed
}

var agentList = []Program{{ID: "claude", Name: "Claude Code"}, {ID: "codex", Name: "Codex"}, {ID: "opencode", Name: "OpenCode"},
	// A model that runs on the machine itself: ~/.local/bin/qwen4 wakes it up,
	// then becomes an OpenCode session on it. See examples/qwen4.
	{ID: "qwen4", Name: "Qwen4 (local)"},
	// The same with ~/.local/bin/unsensored. See examples/unsensored.
	{ID: "unsensored", Name: "UNSENSORED"},
	// Gemini, in Google's Antigravity CLI.
	{ID: "agy", Name: "Gemini"}}

// stopped is printed under the last words of a program that failed to start.
const stopped = "[clawd-office] stopped with code "

var (
	startRe   = regexp.MustCompile(`^(claude|codex|opencode|qwen4|unsensored|agy)-[0-9a-f]{4,8}$`)
	confirmRe = regexp.MustCompile(`enter (to )?(confirm|continue|select)`)
	yesRe     = regexp.MustCompile(`^([❯›>] *)?(\d+\. *)?Yes, (I trust|proceed|continue)|^([❯›>] *)?(\d+\. *)?Trust and continue`)
)

func (s *Service) newInfo(w http.ResponseWriter, r *http.Request) {
	ps := slices.Clone(agentList)
	for i := range ps {
		ps[i].OK = s.program(r.Context(), ps[i].ID) != ""
	}
	writeJSON(w, map[string]any{"agents": ps, "dirs": s.usedDirs(), "waiting": s.waiting(r.Context())})
}

func (s *Service) models(w http.ResponseWriter, r *http.Request) {
	list, known := []Model{}, true
	if s.Models != nil {
		var l []Model
		l, known = s.Models()
		for _, m := range l {
			m.Brain = claudestate.BrainOf(m.ID)
			list = append(list, m)
		}
	}
	writeJSON(w, map[string]any{"models": list, "known": known})
}

// hasModel: OpenCode itself takes any name, and fails at the first request.
func (s *Service) hasModel(id string) bool {
	if s.Models == nil {
		return false
	}
	list, _ := s.Models()
	provider, name, ok := strings.Cut(id, "/")
	return ok && provider != "" && name != "" && slices.ContainsFunc(list, func(m Model) bool { return m.ID == id })
}

// usedDirs is recentDirs, kept for a minute: it reads hundreds of files,
// which takes seconds on a busy disk.
func (s *Service) usedDirs() []string {
	s.dirsMu.Lock()
	defer s.dirsMu.Unlock()
	if s.dirs == nil || time.Since(s.dirsAt) > time.Minute {
		s.dirs, s.dirsAt = recentDirs(s.Opts.ClaudeHome(), 30), time.Now()
	}
	return s.dirs
}

// program finds the program of an agent.
func (s *Service) program(ctx context.Context, agent string) string {
	if v, ok := s.bins.Load(agent); ok { // of the tests
		return v.(string)
	}
	return programs.Find(ctx, agent)
}

// fullPath reads a folder as the user writes it. "" if it is not absolute.
func fullPath(p string) string {
	p = strings.TrimSpace(p)
	if p == "~" || strings.HasPrefix(p, "~/") {
		home, _ := os.UserHomeDir()
		p = filepath.Join(home, p[1:])
	}
	if !filepath.IsAbs(p) || cleanText(p) != p || strings.Contains(p, "\n") {
		return ""
	}
	return filepath.Clean(p)
}

func (s *Service) folder(w http.ResponseWriter, r *http.Request) {
	p := fullPath(r.URL.Query().Get("path"))
	if p == "" {
		http.Error(w, "write the whole path of the folder, from / or ~", http.StatusBadRequest)
		return
	}
	f := Folder{Path: p, Dirs: []string{}, Trusted: map[string]bool{"claude": s.claudeTrusts(p), "codex": s.codexTrusts(p), "opencode": true, "qwen4": true, "unsensored": true, "agy": s.agyTrusts(p)}}
	if st, err := os.Stat(p); err == nil && st.IsDir() {
		f.Exists = true
		es, _ := os.ReadDir(p)
		for _, e := range es {
			dir := e.IsDir()
			if e.Type()&os.ModeSymlink != 0 {
				st, err := os.Stat(filepath.Join(p, e.Name()))
				dir = err == nil && st.IsDir()
			}
			if dir && !strings.HasPrefix(e.Name(), ".") && len(f.Dirs) < 500 {
				f.Dirs = append(f.Dirs, e.Name())
			}
		}
	}
	writeJSON(w, f)
}

// claudeTrusts: was this folder, or one above it, accepted in Claude Code?
// Only that answer is read from its settings.
func (s *Service) claudeTrusts(dir string) bool {
	raw, err := os.ReadFile(s.Opts.ClaudeHome() + ".json")
	if err != nil {
		return false
	}
	var c struct {
		Projects map[string]struct{ HasTrustDialogAccepted bool }
	}
	if json.Unmarshal(raw, &c) != nil {
		return false
	}
	home, _ := os.UserHomeDir()
	for d := dir; ; d = filepath.Dir(d) {
		if c.Projects[d].HasTrustDialogAccepted {
			return d != dir || d != home // asked every time at home
		}
		// A repository answers for itself, whatever is above it.
		if _, err := os.Stat(filepath.Join(d, ".git")); err == nil || d == filepath.Dir(d) {
			return false
		}
	}
}

// codexTrusts looks for [projects."<dir>"] trust_level = "trusted".
func (s *Service) codexTrusts(dir string) bool {
	raw, err := os.ReadFile(filepath.Join(s.Opts.CodexHome(), "config.toml"))
	if err != nil {
		return false
	}
	in := false
	for _, l := range strings.Split(string(raw), "\n") {
		l = strings.TrimSpace(l)
		if strings.HasPrefix(l, "[") {
			in = l == "[projects."+strconv.Quote(dir)+"]" || l == "[projects.'"+dir+"']"
		} else if k, v, ok := strings.Cut(l, "="); in && ok && strings.TrimSpace(k) == "trust_level" {
			return strings.Trim(strings.TrimSpace(v), `"'`) == "trusted"
		}
	}
	return false
}

// agyTrusts: Antigravity asks for each folder, whatever is above it.
func (s *Service) agyTrusts(dir string) bool {
	raw, err := os.ReadFile(filepath.Join(s.Opts.AgyHome(), "settings.json"))
	var c struct{ TrustedWorkspaces []string }
	return err == nil && json.Unmarshal(raw, &c) == nil && slices.Contains(c.TrustedWorkspaces, dir)
}

func (s *Service) newSession(w http.ResponseWriter, r *http.Request) {
	var req Launch
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&req) != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if req.Agent == "" {
		req.Agent = "claude"
	}
	i := slices.IndexFunc(agentList, func(p Program) bool { return p.ID == req.Agent })
	if i < 0 {
		http.Error(w, "unknown agent", http.StatusBadRequest)
		return
	}
	dir, prompt := fullPath(req.Cwd), strings.TrimSpace(cleanText(req.Prompt))
	st, err := os.Stat(dir)
	switch {
	case dir == "", err != nil && !(req.Create && os.IsNotExist(err)), err == nil && !st.IsDir():
		http.Error(w, "this folder does not exist on this machine", http.StatusBadRequest)
		return
	case req.Agent == "codex" && prompt == "":
		// It opens its conversation, the only thing we can see, at the first one.
		http.Error(w, "Codex needs a first request", http.StatusBadRequest)
		return
	case req.Agent == "agy" && prompt == "": // same
		http.Error(w, "Gemini needs a first request", http.StatusBadRequest)
		return
	case req.Model != "" && (req.Agent != "opencode" || !s.hasModel(req.Model)):
		http.Error(w, "this model is not available on this machine", http.StatusBadRequest)
		return
	}
	bin := s.program(r.Context(), req.Agent)
	if bin == "" {
		http.Error(w, agentList[i].Name+" is not installed on this machine", http.StatusConflict)
		return
	}
	sid, hex := newID(req.Agent)
	name := req.Agent + "-" + hex
	script := startScript(prepare(req, bin, sid, dir, prompt), command(req, bin, sid, dir, prompt), dir, err != nil)
	from := dir
	if err != nil {
		from = "/"
	}
	if err := s.open(r.Context(), name, from, script); err != nil {
		http.Error(w, "tmux: "+err.Error(), http.StatusBadGateway)
		return
	}
	if req.Trust {
		go s.trustWhenAsked(name)
	}
	writeJSON(w, map[string]string{"session_id": sid, "tmux": name})
}

// open runs a script in a new tmux session, on the server in use if there is one.
func (s *Service) open(ctx context.Context, name, from, script string) error {
	args := []string{"new-session", "-d", "-s", name, "-x", "120", "-y", "40", "-c", from, programs.Shell(), "-l", "-c", "exec /bin/sh -c " + shellQuote(script)}
	if sock := s.liveServer(ctx); sock != "" {
		_, err := s.tmux(ctx, sock, "", args...)
		return err
	}
	return s.startServer(ctx, args)
}

// newID returns the id a new session will have ("" when the agent chooses
// it) and what its tmux session is named after.
func newID(agent string) (sid, hex string) {
	b := make([]byte, 16)
	rand.Read(b)
	hex = fmt.Sprintf("%x", b[:4])
	switch agent {
	case "claude":
		b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
		sid = fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
	case "opencode", "qwen4", "unsensored":
		sid = fmt.Sprintf("ses_%x", b[:13])
	}
	return sid, hex
}

// prepare is what to run before the program. The terminal of OpenCode has no
// option for the model: the session is created with it, and with its first
// request, which would otherwise stay in the box of a session that exists.
func prepare(l Launch, bin, sid, dir, prompt string) (out [][]string) {
	if l.Agent != "opencode" || l.Model == "" {
		return nil
	}
	post := func(path string, body any) {
		b, _ := json.Marshal(body)
		out = append(out, []string{bin, "api", "POST", path, "-d", string(b)})
	}
	provider, id, _ := strings.Cut(l.Model, "/")
	post("/api/session", map[string]any{"id": sid, "model": map[string]string{"providerID": provider, "id": id}, "location": map[string]string{"directory": dir}})
	if prompt != "" {
		post("/api/session/"+sid+"/prompt", map[string]string{"text": prompt})
	}
	return out
}

func command(l Launch, bin, sid, dir, prompt string) []string {
	cmd := []string{bin}
	switch l.Agent {
	case "claude":
		cmd = append(cmd, "--session-id", sid)
	case "codex":
		// Its own process, not the shared server: we then know for sure
		// which conversation is in which terminal.
		cmd = append(cmd, "--no-daemon")
		if l.Trust { // for this start only; the dotted form is ignored by Codex
			q, _ := json.Marshal(dir) // also a TOML string
			cmd = append(cmd, "-c", "projects={"+string(q)+"={trust_level=\"trusted\"}}")
		}
	case "opencode", "qwen4", "unsensored":
		cmd = append(cmd, "--session", sid)
		if prompt != "" && l.Model == "" { // else already sent, see prepare
			cmd = append(cmd, "--prompt="+prompt)
		}
		return cmd
	case "agy":
		if prompt != "" { // --prompt would answer it and quit
			cmd = append(cmd, "--prompt-interactive="+prompt)
		}
		return cmd
	}
	if prompt != "" {
		cmd = append(cmd, "--", prompt)
	}
	return cmd
}

// startScript (for sh) runs a program, after some others that must succeed, and leaves its last words on the
// screen for a while when it fails at once. An agent that opened the tmux
// server may have left its own marks in the environment: they are removed.
func startScript(before [][]string, cmd []string, dir string, create bool) string {
	line := func(cmd []string) string {
		q := make([]string, len(cmd))
		for i, c := range cmd {
			q[i] = shellQuote(c)
		}
		return strings.Join(q, " ")
	}
	d := shellQuote(dir)
	sc := "unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_SESSION_ID CLAUDE_CODE_CHILD_SESSION; t=$(date +%s); "
	if create {
		sc += "mkdir -p -- " + d + " && "
	}
	sc += "cd -- " + d + " && "
	for _, b := range before {
		sc += line(b) + " >/dev/null && "
	}
	return sc + line(cmd) + "; c=$?; " +
		"if [ $c -ne 0 ] && [ $(($(date +%s)-t)) -lt 60 ]; then printf '\\n" + stopped + "%s\\n' $c; sleep 300; fi"
}

// trustWhenAsked gives the answer the user already gave in the office.
func (s *Service) trustWhenAsked(name string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	for ctx.Err() == nil {
		time.Sleep(400 * time.Millisecond)
		st, sock, pane := s.starting(ctx, name, nil)
		switch st.State {
		case "trust":
			s.trust(ctx, sock, pane)
		case "ready", "failed", "gone":
			return
		}
	}
}

// trustAsked reads the trust question of an agent on a screen: is it there,
// and is the answer yes the selected one?
func trustAsked(screen string) (asked, yes bool) {
	low := strings.ToLower(screen)
	if !strings.Contains(low, "trust") || !confirmRe.MatchString(low) {
		return false, false
	}
	for _, l := range strings.Split(screen, "\n") {
		if l = strings.Trim(l, " │"); yesRe.MatchString(l) {
			return true, strings.HasPrefix(l, "❯") || strings.HasPrefix(l, "›") || strings.HasPrefix(l, ">")
		}
	}
	return false, false
}

// starting finds the session on any tmux server of this user. live is the
// sessions the office sees, nil to look them up.
func (s *Service) starting(ctx context.Context, name string, live map[int]string) (st Starting, socket, pane string) {
	agent, _, _ := strings.Cut(name, "-")
	st = Starting{Tmux: name, Agent: agent, State: "gone"}
	for _, sock := range s.sockets() {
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
		if live == nil {
			live = claudestate.SessionPIDs(s.Opts)
		}
		root, _ := strconv.Atoi(f[1])
		if st.SessionID = s.under(root, live); st.SessionID != "" {
			st.State = "ready" // a real session: never answered here
			return st, sock, f[0]
		}
		if scr, err := s.tmux(ctx, sock, "", "capture-pane", "-p", "-t", f[0]); err == nil {
			st.Screen = strings.Trim(string(scr), "\n ")
			if asked, _ := trustAsked(st.Screen); asked {
				st.State = "trust"
			} else if strings.Contains(st.Screen, stopped) {
				st.State = "failed"
			}
		}
		return st, sock, f[0]
	}
	return st, "", ""
}

// under is the session whose process is root or runs below it.
func (s *Service) under(root int, live map[int]string) string {
	for pid, sid := range live {
		for p, hops := pid, 0; p > 1 && hops < 16; p, hops = claudestate.ParentPID(s.Opts, p), hops+1 {
			if p == root {
				return sid
			}
		}
	}
	return ""
}

func (s *Service) sockets() []string {
	dir := s.socketDir()
	es, _ := os.ReadDir(dir)
	var out []string
	for _, e := range es {
		if e.Type()&os.ModeSocket != 0 {
			out = append(out, filepath.Join(dir, e.Name()))
		}
	}
	return out
}

// waiting lists the sessions started from here that are not there yet.
func (s *Service) waiting(ctx context.Context) []Starting {
	out := []Starting{}
	var live map[int]string
	for _, sock := range s.sockets() {
		names, err := s.tmux(ctx, sock, "", "list-sessions", "-F", "#{session_name}")
		if err != nil {
			continue
		}
		for _, n := range strings.Fields(string(names)) {
			if !startRe.MatchString(n) {
				continue
			}
			if live == nil {
				live = claudestate.SessionPIDs(s.Opts)
			}
			if st, _, _ := s.starting(ctx, n, live); st.State != "ready" && st.State != "gone" {
				out = append(out, st)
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
	st, _, _ := s.starting(r.Context(), name, nil)
	writeJSON(w, st)
}

func (s *Service) startAnswer(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	var req struct {
		Trust *bool
		Key   string
		Stop  bool
	}
	if !startRe.MatchString(name) || json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&req) != nil ||
		(req.Trust == nil && req.Key == "" && !req.Stop) || (req.Key != "" && !keys[req.Key]) {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	// Only while it starts: a key sent later would land in the conversation,
	// and a session at work must never be closed here.
	st, sock, pane := s.starting(r.Context(), name, nil)
	if st.State == "ready" || st.State == "gone" {
		http.Error(w, "this session is not starting any more", http.StatusConflict)
		return
	}
	var err error
	switch {
	case req.Trust != nil && st.State != "trust":
		http.Error(w, "this session is not asking to trust its folder", http.StatusConflict)
		return
	case req.Stop || (req.Trust != nil && !*req.Trust):
		_, err = s.tmux(r.Context(), sock, "", "kill-pane", "-t", pane)
	case req.Trust != nil:
		err = s.trust(r.Context(), sock, pane)
	default:
		_, err = s.tmux(r.Context(), sock, "", "send-keys", "-t", pane, req.Key)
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
