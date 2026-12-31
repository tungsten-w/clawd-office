package main

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/config"
	"github.com/tungsten-w/clawd-office/internal/office"
	"github.com/tungsten-w/clawd-office/internal/programs"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

// The members of a swarm that are not Claude: Codex (codex exec) and the
// models of OpenCode (opencode run). Each has the tools of the office under
// its own name, writes only in the shared folder, and leaves a transcript in
// the form of those of Claude Code, which the live page and the judge read.

// noRights: no tool of the office, no command, no file (the clerk).
const noRights = "aucun"

func seatsDir() string { return filepath.Join(filepath.Dir(config.DefaultPath()), "essaims") }

func (e *engine) modelOf(t office.Turn) string { return cmp.Or(t.Model, e.model) }

func usageLimit(err string) bool {
	l := strings.ToLower(err)
	return strings.Contains(l, "limit") && (strings.Contains(l, "usage") || strings.Contains(l, "hit your") || strings.Contains(l, "reached") || strings.Contains(l, "rate"))
}

// resting lists the limits still reached, and forgets the others.
func resting(rest map[string]time.Time, now time.Time) (keys []string, why string) {
	for k, t := range rest {
		if !now.Before(t) {
			delete(rest, k)
			continue
		}
		keys = append(keys, k)
	}
	slices.Sort(keys)
	for i, k := range keys {
		if i > 0 {
			why += ", "
		}
		why += k + " until " + rest[k].Format("15:04")
	}
	if why != "" {
		why = "usage limit reached: " + why
	}
	return
}

// --- the models

const (
	modelsFresh = 2 * time.Minute
	modelsWait  = 9 * time.Second // the browser gives up after 12 s
)

// seatCatalog lists the models of Codex and OpenCode on this machine. The
// CLIs can be very slow, so it answers from what it knows and asks them behind.
type seatCatalog struct {
	path  string     // the last lists, kept for the next start
	disk  sync.Mutex // held to write path, so that a slow disk does not hold mu
	mu    sync.Mutex // never held while a CLI runs
	lists []*seatList
}

// seatList is what one CLI last said.
type seatList struct {
	provider string
	ask      func() ([]office.SeatModel, error)
	models   []office.SeatModel
	known    bool // it answered once, even with no model
	at       time.Time
	busy     chan struct{} // closed when the refresh under way ends; nil without one
}

func modelsPath() string { return filepath.Join(filepath.Dir(config.DefaultPath()), "models.json") }

func newSeatCatalog(path string, codex, openCode func() ([]office.SeatModel, error)) *seatCatalog {
	c := &seatCatalog{path: path, lists: []*seatList{{provider: "codex", ask: codex}, {provider: "opencode", ask: openCode}}}
	saved := map[string][]office.SeatModel{}
	b, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(b, &saved)
	}
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			log.Printf("models: %v", err) // the CLIs will say it again
		}
		return c
	}
	for _, l := range c.lists {
		l.models, l.known = saved[l.provider] // at stays zero: to refresh
	}
	return c
}

// get answers at once, unless a CLI has never answered: then it waits a little.
func (c *seatCatalog) get() (out []office.SeatModel) {
	late := time.After(modelsWait)
wait:
	for _, done := range c.refresh() {
		select {
		case <-done:
		case <-late:
			break wait
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, l := range c.lists {
		out = append(out, l.models...)
	}
	return out
}

// openCode is what the box that starts a session shows. known is false when
// OpenCode has never answered.
func (c *seatCatalog) openCode() (out []talk.Model, known bool) {
	c.get()
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, l := range c.lists {
		if l.provider != "opencode" {
			continue
		}
		known = l.known
		for _, m := range l.models {
			out = append(out, talk.Model{ID: m.ID, Name: m.Name, Free: m.Free, Context: m.Context})
		}
	}
	return out, known
}

// refresh asks again for the old lists, in the background and once at a time
// for each CLI. It gives what to wait for when nothing is known yet.
func (c *seatCatalog) refresh() (unknown []chan struct{}) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, l := range c.lists {
		if l.busy == nil && time.Since(l.at) > modelsFresh {
			l.busy = make(chan struct{})
			go c.update(l)
		}
		if !l.known {
			unknown = append(unknown, l.busy)
		}
	}
	return unknown
}

func (c *seatCatalog) update(l *seatList) {
	var models []office.SeatModel
	var err error
	// OpenCode may refuse the first request while it starts.
	for try := range 4 {
		time.Sleep(time.Duration(try) * 500 * time.Millisecond)
		if models, err = l.ask(); err == nil {
			break
		}
		log.Printf("models: %v", err)
	}
	c.mu.Lock()
	if err == nil { // else the last list stays, and the next request asks again
		l.models, l.known, l.at = models, true, time.Now()
	}
	close(l.busy)
	l.busy = nil
	c.mu.Unlock()
	if err == nil {
		if err := c.save(); err != nil {
			log.Printf("models: %v", err)
		}
	}
}

func (c *seatCatalog) save() error {
	c.disk.Lock()
	defer c.disk.Unlock()
	saved := map[string][]office.SeatModel{}
	c.mu.Lock()
	for _, l := range c.lists {
		if l.known {
			saved[l.provider] = l.models
		}
	}
	c.mu.Unlock()
	b, err := json.Marshal(saved)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(c.path), 0o700); err != nil {
		return err
	}
	tmp := c.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, c.path)
}

// program finds a CLI as the box that starts a session does.
func program(name string) string {
	if p := os.Getenv("CLAWD_OFFICE_" + strings.ToUpper(name)); p != "" {
		return p
	}
	return programs.Find(context.Background(), name)
}

// askCLI runs a program outside our service, whose sandbox would stop it.
func askCLI(name string, args ...string) ([]byte, error) {
	bin := program(name)
	if bin == "" {
		return nil, nil // not installed
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	home, _ := os.UserHomeDir()
	cmd := exec.CommandContext(ctx, "systemd-run", append([]string{"--user", "--quiet", "--collect", "--pipe", "--wait", "-p", "RuntimeMaxSec=20", "-p", "MemoryMax=2G",
		"--working-directory=" + home, "--setenv=PATH=" + filepath.Dir(bin) + ":" + programs.Path(ctx, name), "--", bin}, args...)...)
	var out bytes.Buffer
	errs := &tail{}
	cmd.Stdout, cmd.Stderr = &out, errs
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("%s: %w %s", name, err, strings.TrimSpace(string(errs.b)))
	}
	if out.Len() == 0 { // nil would mean not installed, and erase the list
		return nil, fmt.Errorf("%s: empty answer", name)
	}
	return out.Bytes(), nil
}

func codexModels() ([]office.SeatModel, error) {
	b, err := askCLI("codex", "debug", "models")
	if b == nil || err != nil {
		return nil, err
	}
	return readCodexModels(b)
}

func readCodexModels(b []byte) (out []office.SeatModel, err error) {
	var doc struct {
		Models []struct {
			Slug       string `json:"slug"`
			Name       string `json:"display_name"`
			Visibility string `json:"visibility"`
			Context    int    `json:"context_window"`
		} `json:"models"`
	}
	if err := json.Unmarshal(b, &doc); err != nil {
		return nil, err
	}
	if doc.Models == nil { // an error in JSON, not an empty list
		return nil, errors.New("no list of models in the answer")
	}
	for _, m := range doc.Models {
		if m.Slug != "" && m.Visibility == "list" {
			out = append(out, office.SeatModel{Provider: "codex", ID: m.Slug, Name: cmp.Or(m.Name, m.Slug), Context: m.Context})
		}
	}
	return out, nil
}

// openCodeModels asks OpenCode itself: a provider connected there shows here.
func openCodeModels() ([]office.SeatModel, error) {
	b, err := askCLI("opencode", "api", "--standalone", "get", "/api/model")
	if b == nil || err != nil {
		return nil, err
	}
	return readModels(b)
}

func readModels(b []byte) (out []office.SeatModel, err error) {
	var doc struct {
		Data []struct {
			ID       string `json:"id"`
			Provider string `json:"providerID"`
			Type     string `json:"type"`
			Name     string `json:"name"`
			Status   string `json:"status"`
			Enabled  *bool  `json:"enabled"`
			Can      struct {
				Tools bool `json:"tools"`
			} `json:"capabilities"`
			Time struct {
				Released int64 `json:"released"`
			} `json:"time"`
			Cost []struct {
				Input  float64 `json:"input"`
				Output float64 `json:"output"`
			} `json:"cost"`
			Limit struct {
				Context int `json:"context"`
			} `json:"limit"`
		} `json:"data"`
	}
	if err := json.Unmarshal(b, &doc); err != nil {
		return nil, err
	}
	if doc.Data == nil { // an error in JSON, not an empty list
		return nil, errors.New("no list of models in the answer")
	}
	for _, m := range doc.Data {
		// A member works with tools: a model without them cannot even vote.
		if m.Type != "" && m.Type != "chat" || !m.Can.Tools || m.Enabled != nil && !*m.Enabled || m.Status == "deprecated" {
			continue
		}
		free := len(m.Cost) > 0
		for _, c := range m.Cost {
			free = free && c.Input == 0 && c.Output == 0
		}
		out = append(out, office.SeatModel{Provider: "opencode", ID: m.Provider + "/" + m.ID, Name: cmp.Or(m.Name, m.ID), Free: free, Context: m.Limit.Context, Released: m.Time.Released})
	}
	return out, nil
}

// --- the transcript

// diary writes what a member does, one JSON object a line, like Claude Code.
type diary struct {
	f    *os.File
	n    int
	last string // what it said last
}

func (e *engine) diary(sid string) *diary {
	f, err := os.OpenFile(filepath.Join(e.seats, sid+".jsonl"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		log.Print(err) // the turn matters more
	}
	d := &diary{f: f}
	d.line("user", "turn")
	return d
}

func (d *diary) line(kind string, content any) {
	if d.f == nil {
		return
	}
	d.n++
	now := time.Now()
	b, _ := json.Marshal(map[string]any{"type": kind, "uuid": fmt.Sprintf("%x-%d", now.UnixNano(), d.n), "timestamp": now, "message": map[string]any{"content": content}})
	d.f.Write(append(b, '\n'))
}

func (d *diary) says(kind, text string) {
	if strings.TrimSpace(text) != "" {
		if kind == "text" {
			d.last = text
		}
		field := map[string]string{"text": "text", "thinking": "thinking"}[kind]
		d.line("assistant", []any{map[string]any{"type": kind, field: text}})
	}
}

func (d *diary) tool(id, name string, input any, out string, bad bool) {
	d.line("assistant", []any{map[string]any{"type": "tool_use", "id": id, "name": name, "input": input}})
	d.line("user", []any{map[string]any{"type": "tool_result", "tool_use_id": id, "is_error": bad, "content": cut(out, 2000)}})
}

func (d *diary) close() {
	if d.f != nil {
		d.f.Close()
	}
}

func cut(s string, n int) string {
	if len(s) > n {
		return strings.ToValidUTF8(s[:n], "") + "…"
	}
	return s
}

// lines gives each full line written to it to f.
type lines struct {
	buf []byte
	f   func([]byte)
}

func (l *lines) Write(b []byte) (int, error) {
	l.buf = append(l.buf, b...)
	for {
		i := bytes.IndexByte(l.buf, '\n')
		if i < 0 {
			return len(b), nil
		}
		l.f(l.buf[:i])
		l.buf = l.buf[i+1:]
	}
}

// tail keeps the end of what a program says on its error output.
type tail struct{ b []byte }

func (t *tail) Write(b []byte) (int, error) {
	t.b = append(t.b, b...)
	if len(t.b) > 4000 {
		t.b = t.b[len(t.b)-4000:]
	}
	return len(b), nil
}

// result settles how a turn ended from what was read of it.
func result(x office.Ended, name string, done bool, errs string, err error) office.Ended {
	if x.Error == "" && (err != nil || !done) {
		x.Error = cmp.Or(strings.TrimSpace(errs), name+" stopped without an answer")
	}
	x.Limit = x.Limit || usageLimit(x.Error)
	return x
}

// --- Codex

// codex runs a turn of a Codex member. It reads files through its shell, so
// it keeps one whatever the rights: its sandbox writes only in the shared
// folder and has no network. With commands allowed, its automatic reviewer
// may let one out of the sandbox.
func (e *engine) codex(ctx context.Context, t office.Turn, env map[string]string) (x office.Ended) {
	bin := program("codex")
	if bin == "" {
		x.Error = "codex is not installed on this machine"
		return
	}
	// Codex chooses the id of the thread, and keeps the rules of its first turn.
	mark := filepath.Join(e.seats, t.SID+".thread")
	b, _ := os.ReadFile(mark)
	thread, had, _ := strings.Cut(strings.TrimSpace(string(b)), " ")
	sum := fmt.Sprintf("%x", sha256.Sum256([]byte(t.Rules)))
	prompt := t.Prompt
	if thread != "" && had != sum {
		prompt = "Your rules as a member changed; these replace the former ones:\n" + t.Rules + "\n\n" + prompt
	}

	d := e.diary(t.SID)
	defer d.close()
	done := false
	out := &lines{f: func(l []byte) {
		id, end := codexLine(l, d, &x)
		if id != "" {
			os.WriteFile(mark, []byte(id+" "+sum+"\n"), 0o600)
		}
		done = done || end
	}}
	errs := &tail{}
	cmd := exec.CommandContext(ctx, bin, codexArgs(e.modelOf(t), e.rights, e.self, t.Rules, thread, env)...)
	cmd.Dir, cmd.Stdin, cmd.Stdout, cmd.Stderr = e.dir, strings.NewReader(prompt), out, errs
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM) }
	cmd.WaitDelay = 10 * time.Second
	err := cmd.Run()
	x = result(x, "codex", done, string(errs.b), err)
	x.Result = d.last
	if x.Limit {
		x.Until = claudestate.CodexReset(x.Error, time.Now())
	}
	if thread != "" && !done && strings.Contains(strings.ToLower(x.Error), "no rollout found") {
		os.Remove(mark) // its history was deleted: it starts again
	}
	return x
}

// codexReviews: this Codex can have a reviewer approve what leaves the
// sandbox. An older one refuses the option, and then stays in the sandbox.
var codexReviews = sync.OnceValue(func() bool {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	b, err := exec.CommandContext(ctx, program("codex"), "exec", "--help").Output()
	return err != nil || bytes.Contains(b, []byte("--approve-for-me"))
})

func codexArgs(model, rights, self, rules, thread string, env map[string]string) []string {
	str := func(s string) string { b, _ := json.Marshal(s); return string(b) } // also a TOML string
	vars := []string{}
	for k, v := range env {
		vars = append(vars, k+"="+str(v))
	}
	slices.Sort(vars)
	if rights == noRights {
		return []string{"exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "--thread-source", "essaim", "--model", model,
			"-c", "developer_instructions=" + str(rules), "--sandbox", "read-only", "-c", `approval_policy="never"`, "-"}
	}
	args := []string{"exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "--thread-source", "essaim", "--model", model, "-c", `web_search="live"`,
		"-c", "developer_instructions=" + str(rules),
		"-c", fmt.Sprintf(`mcp_servers.clawd-office={command=%s,args=["mcp"],env={%s},default_tools_approval_mode="approve",required=true}`, str(self), strings.Join(vars, ","))}
	if rights == "auto" && codexReviews() {
		args = append(args, "--approve-for-me")
	} else {
		args = append(args, "--sandbox", "workspace-write", "-c", `approval_policy="never"`)
	}
	if thread != "" {
		args = append(args, "resume", thread)
	}
	return append(args, "-")
}

// codexLine reads one event of codex exec --json.
func codexLine(l []byte, d *diary, x *office.Ended) (thread string, done bool) {
	var r struct {
		Type    string `json:"type"`
		Thread  string `json:"thread_id"`
		Message string `json:"message"`
		Error   struct {
			Message string `json:"message"`
		} `json:"error"`
		Item struct {
			ID      string          `json:"id"`
			Type    string          `json:"type"`
			Text    string          `json:"text"`
			Server  string          `json:"server"`
			Tool    string          `json:"tool"`
			Args    json.RawMessage `json:"arguments"`
			Status  string          `json:"status"`
			Command string          `json:"command"`
			Output  string          `json:"aggregated_output"`
			Query   string          `json:"query"`
			Result  struct {
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"result"`
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
			Changes []struct {
				Path string `json:"path"`
				Kind string `json:"kind"`
			} `json:"changes"`
		} `json:"item"`
	}
	if json.Unmarshal(l, &r) != nil {
		return
	}
	i := r.Item
	id, bad := fmt.Sprint(i.ID, "-", d.n), i.Status == "failed" // item numbers start again each turn
	switch {
	case r.Type == "thread.started":
		return r.Thread, false
	case r.Type == "turn.completed":
		x.Error = "" // an error before it was got over
		return "", true
	case r.Type == "turn.failed":
		x.Error = cmp.Or(r.Error.Message, x.Error, "the turn failed")
	case r.Type == "error":
		x.Error = r.Message
	case r.Type != "item.completed":
	case i.Type == "agent_message":
		d.says("text", i.Text)
	case i.Type == "reasoning":
		d.says("thinking", i.Text)
	case i.Type == "mcp_tool_call":
		out := i.Error.Message
		for _, c := range i.Result.Content {
			out += c.Text
		}
		d.tool(id, "mcp__"+i.Server+"__"+i.Tool, i.Args, out, bad)
	case i.Type == "command_execution":
		d.tool(id, "Bash", map[string]string{"command": i.Command}, i.Output, bad)
	case i.Type == "web_search":
		d.tool(id, "WebSearch", map[string]string{"query": i.Query}, "", bad)
	case i.Type == "file_change":
		for k, c := range i.Changes {
			name := "Edit"
			if c.Kind == "add" {
				name = "Write"
			}
			d.tool(fmt.Sprint(id, ".", k), name, map[string]string{"file_path": c.Path}, "", bad)
		}
	}
	return "", false
}

// --- OpenCode

type rule struct {
	Action   string `json:"action"`
	Resource string `json:"resource"`
	Effect   string `json:"effect"`
}

// openCodeConfig is the member as OpenCode sees it, on top of the user's own
// configuration (their providers): one agent, with the rights of the swarm.
func openCodeConfig(rights, self, rules string, env map[string]string) string {
	allow := []rule{{"*", "*", "deny"}}
	for _, a := range []string{"read", "edit", "glob", "grep", "webfetch", "websearch", "clawd-office_*"} {
		allow = append(allow, rule{a, "*", "allow"})
	}
	allow = append(allow, rule{"read", "*.env", "deny"}, rule{"external_directory", "*", "deny"})
	if rights == "auto" {
		allow = append(allow, rule{"shell", "*", "allow"})
	}
	if rights == noRights {
		b, _ := json.Marshal(map[string]any{"default_agent": "member", "agents": map[string]any{"member": map[string]any{"mode": "primary", "system": rules, "permissions": allow[:1]}}})
		return string(b)
	}
	b, _ := json.Marshal(map[string]any{
		"mcp":           map[string]any{"servers": map[string]any{"clawd-office": map[string]any{"type": "local", "command": []string{self, "mcp"}, "environment": env}}},
		"default_agent": "member",
		"agents":        map[string]any{"member": map[string]any{"mode": "primary", "system": rules, "permissions": allow}},
	})
	return string(b)
}

// opencode runs a turn of an OpenCode member. OpenCode has no sandbox of its
// own, so systemd gives it one: the home is read-only but for the shared
// folder and its own data.
func (e *engine) opencode(ctx context.Context, t office.Turn, env map[string]string) (x office.Ended) {
	bin := program("opencode")
	if bin == "" {
		x.Error = "opencode is not installed on this machine"
		return
	}
	unit := "clawd-tour-" + t.SID
	args := []string{"--user", "--quiet", "--collect", "--pipe", "--wait", "--unit=" + unit, "--working-directory=" + e.dir,
		"-p", "Nice=10", "-p", "MemoryMax=40%", "-p", fmt.Sprintf("RuntimeMaxSec=%d", int(turnTime.Seconds())+30),
		"-p", "NoNewPrivileges=yes", "-p", "ProtectSystem=strict", "-p", "ProtectHome=read-only"}
	if u := engineUnit(e.swarm); exec.CommandContext(ctx, "systemctl", "--user", "is-active", "--quiet", u).Run() == nil {
		args = append(args, "-p", "BindsTo="+u+".service", "-p", "After="+u+".service") // it stops with the engine
	}
	for _, d := range append(openCodeDirs(e.home), e.dir) {
		os.MkdirAll(d, 0o700)
		args = append(args, "-p", "ReadWritePaths="+strings.ReplaceAll(d, " ", `\x20`))
	}
	args = append(args, "--setenv=PATH="+os.Getenv("PATH"), "--setenv=OPENCODE_DISABLE_PROJECT_CONFIG=1", "--setenv=OPENCODE_DISABLE_AUTOUPDATE=1",
		"--setenv=OPENCODE_CONFIG_CONTENT="+openCodeConfig(e.rights, e.self, t.Rules, env),
		"--", bin, "run", "--standalone", "--format", "json", "--thinking", "--title", t.Name+" · "+e.swarm,
		"--model", t.Model, "--agent", "member", "--session", "ses_"+strings.ReplaceAll(t.SID, "-", ""))

	d := e.diary(t.SID)
	defer d.close()
	done := false
	errs := &tail{}
	cmd := exec.CommandContext(ctx, "systemd-run", args...)
	cmd.Stdin, cmd.Stderr = strings.NewReader(t.Prompt), errs
	cmd.Stdout = &lines{f: func(l []byte) { done = openCodeLine(l, d, &x, time.Now()) || done }}
	cmd.Cancel = func() error {
		stop, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		return exec.CommandContext(stop, "systemctl", "--user", "stop", unit).Run()
	}
	cmd.WaitDelay = 10 * time.Second
	err := cmd.Run()
	x = result(x, "opencode", done, string(errs.b), err)
	x.Result = d.last
	return x
}

func openCodeDirs(home string) (out []string) {
	for _, v := range [][2]string{{"XDG_DATA_HOME", ".local/share"}, {"XDG_STATE_HOME", ".local/state"}, {"XDG_CACHE_HOME", ".cache"}} {
		out = append(out, filepath.Join(cmp.Or(os.Getenv(v[0]), filepath.Join(home, v[1])), "opencode"))
	}
	return
}

var openCodeTools = map[string]string{"shell": "Bash", "bash": "Bash", "read": "Read", "write": "Write", "edit": "Edit", "patch": "Edit", "glob": "Glob", "grep": "Grep", "webfetch": "WebFetch", "websearch": "WebSearch"}

// openCodeLine reads one event of opencode run --format json.
func openCodeLine(l []byte, d *diary, x *office.Ended, now time.Time) (done bool) {
	var r struct {
		Type  string `json:"type"`
		Error struct {
			Type    string `json:"type"`
			Message string `json:"message"`
			Retry   int64  `json:"retryAfterMs"`
		} `json:"error"`
		Part struct {
			ID     string  `json:"id"`
			Tool   string  `json:"tool"`
			Text   string  `json:"text"`
			Reason string  `json:"reason"`
			Cost   float64 `json:"cost"`
			State  struct {
				Status string         `json:"status"`
				Input  map[string]any `json:"input"`
				Output string         `json:"output"`
				Error  string         `json:"error"`
			} `json:"state"`
		} `json:"part"`
	}
	if json.Unmarshal(l, &r) != nil {
		return false
	}
	p := r.Part
	switch r.Type {
	case "text":
		d.says("text", p.Text)
	case "reasoning":
		d.says("thinking", p.Text)
	case "tool_use":
		name, in := openCodeTools[p.Tool], p.State.Input
		if n, ok := strings.CutPrefix(p.Tool, "clawd-office_"); ok {
			name = "mcp__clawd-office__" + n
		}
		if path, ok := in["path"]; ok && in["file_path"] == nil {
			in["file_path"] = path
		}
		d.tool(fmt.Sprint(p.ID, "-", d.n), cmp.Or(name, p.Tool), in, p.State.Output+p.State.Error, p.State.Status == "error")
	case "step_finish":
		x.Cost += p.Cost
		if p.Reason != "tool-calls" {
			x.Error = ""
			return true
		}
	case "error":
		x.Error = cmp.Or(r.Error.Message, r.Error.Type, "the turn failed")
		kind := r.Error.Type
		x.Limit = claudestate.OpenCodeLimit(kind) || kind == "provider.rate-limit"
		switch {
		case r.Error.Retry > 0:
			x.Until = now.Add(time.Duration(r.Error.Retry) * time.Millisecond)
		case kind == "provider.rate-limit":
			x.Until = now.Add(2 * time.Minute)
		}
	}
	return false
}

// sweep removes the transcripts of the swarms of long ago.
func sweep(dir string, now time.Time) error {
	l, err := os.ReadDir(dir)
	for _, f := range l {
		ext := filepath.Ext(f.Name())
		if i, e := f.Info(); e == nil && i.Mode().IsRegular() && (ext == ".jsonl" || ext == ".thread" || ext == ".partage") && now.Sub(i.ModTime()) > 30*24*time.Hour {
			err = errors.Join(err, os.Remove(filepath.Join(dir, f.Name())))
		}
	}
	return err
}

// dismissed gives the fired members the id under which their program knows
// their conversation. One that never took a turn has none.
func dismissed(l []office.Dismissed, seats string) (out []talk.Dismissed) {
	for _, d := range l {
		id := d.SID
		switch d.Provider {
		case "codex":
			b, _ := os.ReadFile(filepath.Join(seats, d.SID+".thread"))
			thread, _, _ := strings.Cut(strings.TrimSpace(string(b)), " ")
			if thread == "" {
				continue
			}
			id = "codex-" + thread
		case "opencode":
			id = "ses_" + strings.ReplaceAll(d.SID, "-", "")
		}
		out = append(out, talk.Dismissed{SessionID: id, Name: d.Name, Angle: d.Angle, Swarm: d.Swarm, Fired: d.Fired})
	}
	return out
}
