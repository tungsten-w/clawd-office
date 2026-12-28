package talk

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

// What a message box needs to feel like Claude Code's own:
//
//	GET  /talk/{sid}/commands        skills and custom commands of the session
//	GET  /talk/{sid}/files?q=        project files, for @mentions
//	POST /talk/{sid}/upload?name=    keep an attachment here -> {"path"}
//	GET  /talk/new                   {"dirs","waiting"} folders Claude Code was used in
//	POST /talk/new                   {"cwd","prompt"} -> {"session_id","tmux"}, then see launch.go

const (
	maxUpload  = 20 << 20
	keepUpload = 7 * 24 * time.Hour
)

// Command is a "/" command that is not built into Claude Code.
type Command struct {
	Name string `json:"name"`
	Desc string `json:"desc,omitempty"`
	Hint string `json:"hint,omitempty"`
}

func (s *Service) commands(w http.ResponseWriter, r *http.Request) {
	sess, ok := s.session(w, r)
	if !ok {
		return
	}
	out := []Command{}
	if !strings.HasPrefix(sess.SessionID, "codex-") && sess.Provider != "opencode" {
		out = listCommands(s.Opts.ClaudeHome(), sess.Cwd)
	}
	writeJSON(w, map[string]any{"commands": out})
}

func listCommands(claude, cwd string) []Command {
	seen, out := map[string]bool{}, []Command{}
	add := func(name, file string) {
		if seen[name] {
			return
		}
		c, ok := readCommand(file)
		if !ok {
			return
		}
		seen[name], c.Name = true, name
		out = append(out, c)
	}
	scan := func(base, prefix string) {
		skills, _ := filepath.Glob(filepath.Join(base, "skills", "*", "SKILL.md"))
		for _, f := range skills {
			add(prefix+filepath.Base(filepath.Dir(f)), f)
		}
		root := filepath.Join(base, "commands")
		filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() && strings.HasSuffix(p, ".md") {
				add(prefix+strings.TrimSuffix(filepath.Base(p), ".md"), p)
			}
			return nil
		})
	}
	// The project's first, from its folder up.
	for d := filepath.Clean(cwd); filepath.IsAbs(d) && d != "/" && filepath.Join(d, ".claude") != claude; d = filepath.Dir(d) {
		scan(filepath.Join(d, ".claude"), "")
	}
	scan(claude, "")
	var on struct {
		EnabledPlugins map[string]any `json:"enabledPlugins"`
	}
	readJSON(filepath.Join(claude, "settings.json"), &on)
	var inst struct {
		Plugins map[string][]struct {
			InstallPath string `json:"installPath"`
		} `json:"plugins"`
	}
	readJSON(filepath.Join(claude, "plugins", "installed_plugins.json"), &inst)
	for id, vs := range inst.Plugins {
		if on.EnabledPlugins[id] == false {
			continue
		}
		name, _, _ := strings.Cut(id, "@")
		for _, v := range vs {
			scan(v.InstallPath, name+":")
		}
	}
	synced, _ := filepath.Glob(filepath.Join(claude, "skills", "synced", "[^.]*", "*", "SKILL.md"))
	for _, f := range synced {
		add("anthropic-skills:"+filepath.Base(filepath.Dir(f)), f)
	}
	slices.SortFunc(out, func(a, b Command) int { return strings.Compare(a.Name, b.Name) })
	return out
}

func readJSON(path string, v any) {
	if b, err := os.ReadFile(path); err == nil {
		json.Unmarshal(b, v)
	}
}

// readCommand reads the front matter of a command or skill file. ok is false
// when the user cannot call it.
func readCommand(path string) (c Command, ok bool) {
	f, err := os.Open(path)
	if err != nil {
		return c, false
	}
	defer f.Close()
	sc := bufio.NewScanner(io.LimitReader(f, 32<<10))
	sc.Buffer(nil, 32<<10)
	meta, key := map[string]string{}, ""
	if !sc.Scan() {
		return c, true
	}
	if first := strings.TrimSpace(sc.Text()); first != "---" {
		c.Desc = clean(strings.TrimLeft(first, "# "))
		return c, true
	}
	for sc.Scan() {
		l := sc.Text()
		if strings.TrimSpace(l) == "---" {
			break
		}
		if k, v, found := strings.Cut(l, ":"); found && !strings.HasPrefix(l, " ") {
			key = strings.TrimSpace(k)
			v = strings.TrimSpace(v)
			if v == ">" || v == "|" || v == ">-" || v == "|-" {
				v = ""
			}
			meta[key] = strings.Trim(v, `"'`)
		} else if key != "" {
			meta[key] = strings.TrimSpace(meta[key] + " " + strings.TrimSpace(l))
		}
	}
	c.Desc, c.Hint = clean(meta["description"]), clean(meta["argument-hint"])
	return c, meta["user-invocable"] != "false"
}

func clean(s string) string {
	if r := []rune(s); len(r) > 160 {
		return string(r[:159]) + "…"
	}
	return s
}

func (s *Service) files(w http.ResponseWriter, r *http.Request) {
	sess, ok := s.session(w, r)
	if !ok {
		return
	}
	writeJSON(w, map[string]any{"files": matchFiles(projectFiles(r.Context(), sess.Cwd), r.URL.Query().Get("q"), 30)})
}

func projectFiles(ctx context.Context, dir string) []string {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	// fsmonitor off: it would run a program named by the repository.
	cmd := exec.CommandContext(ctx, "git", "-c", "core.fsmonitor=false", "-C", dir, "ls-files", "-co", "--exclude-standard", "-z")
	if out, err := cmd.Output(); err == nil {
		return strings.FieldsFunc(string(out), func(r rune) bool { return r == 0 })
	}
	var fs_ []string
	filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if ctx.Err() != nil || len(fs_) >= 5000 {
			return fs.SkipAll
		}
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if n := d.Name(); p != dir && (strings.HasPrefix(n, ".") || n == "node_modules") {
				return fs.SkipDir
			}
			return nil
		}
		if rel, err := filepath.Rel(dir, p); err == nil {
			fs_ = append(fs_, rel)
		}
		return nil
	})
	return fs_
}

// matchFiles puts names that start with q first, then names, then paths
// that contain it; short paths before long ones.
func matchFiles(all []string, q string, n int) []string {
	q = strings.ToLower(q)
	rank := func(f string) int {
		f = strings.ToLower(f)
		base := filepath.Base(f)
		switch {
		case strings.HasPrefix(base, q):
			return 0
		case strings.Contains(base, q):
			return 1
		case strings.Contains(f, q):
			return 2
		}
		return 3
	}
	out := []string{}
	for _, f := range all {
		if rank(f) < 3 {
			out = append(out, f)
		}
	}
	slices.SortStableFunc(out, func(a, b string) int {
		if d := rank(a) - rank(b); d != 0 {
			return d
		}
		if d := len(a) - len(b); d != 0 {
			return d
		}
		return strings.Compare(a, b)
	})
	return out[:min(n, len(out))]
}

var unsafeName = regexp.MustCompile(`[^A-Za-z0-9._-]+`)

func (s *Service) upload(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.session(w, r); !ok {
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxUpload))
	if err != nil {
		http.Error(w, "file too big (20 MB at most)", http.StatusRequestEntityTooLarge)
		return
	}
	if len(data) == 0 {
		http.Error(w, "empty file", http.StatusBadRequest)
		return
	}
	dir := filepath.Join(filepath.Dir(s.TokenPath), "uploads")
	name := strings.Trim(unsafeName.ReplaceAllString(filepath.Base(r.URL.Query().Get("name")), "-"), "-.")
	if name == "" {
		name = "fichier"
	}
	name = name[max(0, len(name)-60):]
	id := make([]byte, 4)
	rand.Read(id)
	path := filepath.Join(dir, hex.EncodeToString(id)+"-"+name)
	if err := errors.Join(os.MkdirAll(dir, 0o700), os.WriteFile(path, data, 0o600)); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	// Only this route writes there: old attachments go.
	if old, err := os.ReadDir(dir); err == nil {
		for _, e := range old {
			if st, err := e.Info(); err == nil && st.Mode().IsRegular() && time.Since(st.ModTime()) > keepUpload {
				os.Remove(filepath.Join(dir, e.Name()))
			}
		}
	}
	writeJSON(w, map[string]string{"path": path})
}

// Permission modes, as Claude Code writes them under its prompt.
var modeText = []struct{ text, mode string }{
	{"accept edits on", "acceptEdits"}, {"plan mode on", "plan"}, {"auto mode on", "auto"},
	{"bypass permissions on", "bypassPermissions"}, {"don't ask on", "dontAsk"},
}

func parseMode(screen string) string {
	ls := strings.Split(strings.TrimRight(screen, "\n "), "\n")
	for i := len(ls) - 1; i >= max(0, len(ls)-8); i-- {
		for _, m := range modeText {
			if strings.Contains(ls[i], m.text) {
				return m.mode
			}
		}
	}
	return "default"
}

func (s *Service) mode(ctx context.Context, socket, pane string) (string, error) {
	out, err := s.tmux(ctx, socket, "", "capture-pane", "-p", "-t", pane)
	if err != nil {
		return "", err
	}
	return parseMode(string(out)), nil
}

var errNoMode = errors.New("this mode is not offered in this session")

// setMode presses Shift+Tab until the mode is the wanted one.
func (s *Service) setMode(ctx context.Context, socket, pane, want string) error {
	for range 8 {
		got, err := s.mode(ctx, socket, pane)
		if err != nil || got == want {
			return err
		}
		if _, err := s.tmux(ctx, socket, "", "send-keys", "-t", pane, "BTab"); err != nil {
			return err
		}
		for range 10 { // until the screen follows
			time.Sleep(40 * time.Millisecond)
			if now, err := s.mode(ctx, socket, pane); err != nil || now != got {
				break
			}
		}
	}
	return errNoMode
}

func (s *Service) newDirs(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, map[string]any{"dirs": recentDirs(s.Opts.ClaudeHome(), 30), "waiting": s.waiting(r.Context())})
}

// recentDirs lists the folders of past sessions, latest first.
func recentDirs(claude string, n int) []string {
	type proj struct {
		file string
		at   time.Time
	}
	var ps []proj
	dirs, _ := os.ReadDir(filepath.Join(claude, "projects"))
	for _, d := range dirs {
		files, _ := os.ReadDir(filepath.Join(claude, "projects", d.Name()))
		var last proj
		for _, f := range files {
			if st, err := f.Info(); err == nil && strings.HasSuffix(f.Name(), ".jsonl") && st.ModTime().After(last.at) {
				last = proj{filepath.Join(claude, "projects", d.Name(), f.Name()), st.ModTime()}
			}
		}
		if last.file != "" {
			ps = append(ps, last)
		}
	}
	slices.SortFunc(ps, func(a, b proj) int { return b.at.Compare(a.at) })
	out := []string{}
	for _, p := range ps {
		if len(out) >= n {
			break
		}
		d := cwdOf(p.file)
		if st, err := os.Stat(d); d != "" && err == nil && st.IsDir() && !slices.Contains(out, d) && !strings.HasPrefix(d, os.TempDir()+"/") {
			out = append(out, d)
		}
	}
	return out
}

func cwdOf(file string) string {
	f, err := os.Open(file)
	if err != nil {
		return ""
	}
	defer f.Close()
	sc := bufio.NewScanner(io.LimitReader(f, 1<<20))
	sc.Buffer(nil, 1<<20)
	for sc.Scan() {
		var rec struct{ Cwd string }
		if json.Unmarshal(sc.Bytes(), &rec) == nil && rec.Cwd != "" {
			return rec.Cwd
		}
	}
	return ""
}

func (s *Service) newSession(w http.ResponseWriter, r *http.Request) {
	var req struct{ Cwd, Prompt string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&req) != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	home, _ := os.UserHomeDir()
	if req.Cwd == "~" || strings.HasPrefix(req.Cwd, "~/") {
		req.Cwd = filepath.Join(home, req.Cwd[1:])
	}
	if st, err := os.Stat(req.Cwd); err != nil || !st.IsDir() || !filepath.IsAbs(req.Cwd) {
		http.Error(w, "this folder does not exist on this machine", http.StatusBadRequest)
		return
	}
	bin, err := exec.LookPath("claude")
	if err != nil {
		bin = filepath.Join(home, ".local", "bin", "claude")
		if _, err := os.Stat(bin); err != nil {
			http.Error(w, "claude is not installed on this machine", http.StatusConflict)
			return
		}
	}
	b := make([]byte, 16)
	rand.Read(b)
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	sid := fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
	name := "claude-" + sid[:8]
	// A login shell, for the user's PATH.
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/sh"
	}
	script := "exec " + shellQuote(bin) + " --session-id " + sid
	if p := strings.TrimSpace(cleanText(req.Prompt)); p != "" {
		script += " -- " + shellQuote(p)
	}
	args := []string{"new-session", "-d", "-s", name, "-x", "120", "-y", "40", "-c", req.Cwd, shell, "-l", "-c", script}
	if sock := s.liveServer(r.Context()); sock != "" {
		_, err = s.tmux(r.Context(), sock, "", args...)
	} else {
		err = s.startServer(r.Context(), args)
	}
	if err != nil {
		http.Error(w, "tmux: "+err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]string{"session_id": sid, "tmux": name})
}

// shellQuote works in sh and in fish. It never ends in ";", which tmux would
// take as the end of its own command.
func shellQuote(s string) string {
	return "'" + strings.NewReplacer(`\`, `'"\\"'`, `'`, `'"'"'`).Replace(s) + "'"
}

// liveServer is the socket of a running tmux server, the default one first.
func (s *Service) liveServer(ctx context.Context) string {
	dir := s.socketDir()
	socks, _ := os.ReadDir(dir)
	names := []string{"default"}
	for _, e := range socks {
		if e.Name() != "default" && e.Type()&os.ModeSocket != 0 {
			names = append(names, e.Name())
		}
	}
	for _, n := range names {
		sock := filepath.Join(dir, n)
		if out, err := s.tmux(ctx, sock, "", "list-sessions", "-F", "x"); err == nil && len(out) > 0 {
			return sock
		}
	}
	return ""
}

// startServer starts tmux outside our own service: its sandbox (read-only
// home) and its restarts must not reach the sessions.
func (s *Service) startServer(ctx context.Context, args []string) error {
	bin := s.Tmux
	if bin == "" {
		bin = "tmux"
	}
	cmd := append([]string{bin}, args...)
	if run, err := exec.LookPath("systemd-run"); err == nil {
		cmd = append([]string{run, "--user", "--quiet", "--collect", "-p", "Type=forking", "-p", "KillMode=process", "--"}, cmd...)
	}
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	if out, err := exec.CommandContext(ctx, cmd[0], cmd[1:]...).CombinedOutput(); err != nil {
		return fmt.Errorf("%w %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}
