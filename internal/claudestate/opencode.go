package claudestate

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// OpenCode integration: the TUI runs as `opencode -s ses_...` in a terminal.
// Discovery reads /proc (cmdline + tty), state and conversation come from the
// local OpenCode HTTP API announced in <OpenCodeDir>/service.json. Everything
// stays read-only and on loopback; typing into the TUI goes through tmux like
// for Claude Code.

var openCodeIDRe = regexp.MustCompile(`^ses_[A-Za-z0-9]+$`)

var openCodeHTTP = &http.Client{Timeout: 1500 * time.Millisecond}

type openCodeService struct {
	url, password, version string
}

func openCodeServiceInfo(o Options) (openCodeService, bool) {
	o.defaults()
	if o.OpenCodeDir == "" || o.OpenCodeDir == "-" {
		return openCodeService{}, false
	}
	raw, err := os.ReadFile(filepath.Join(o.OpenCodeDir, "service.json"))
	if err != nil {
		return openCodeService{}, false
	}
	var s struct {
		URL, Password, Version string
	}
	if json.Unmarshal(raw, &s) != nil || !strings.HasPrefix(s.URL, "http://127.0.0.1:") || s.Password == "" {
		return openCodeService{}, false
	}
	return openCodeService{url: strings.TrimRight(s.URL, "/"), password: s.Password, version: s.Version}, true
}

func openCodeGet(o Options, path string, out any) error {
	svc, ok := openCodeServiceInfo(o)
	if !ok {
		return errors.New("opencode service unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", svc.url+path, nil)
	if err != nil {
		return err
	}
	req.SetBasicAuth("opencode", svc.password)
	resp, err := openCodeHTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return errors.New("opencode api: " + resp.Status)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// openCodeSessionArg returns the session id passed to the CLI, if any.
func openCodeSessionArg(args []string) string {
	for i, a := range args {
		if openCodeIDRe.MatchString(a) {
			return a
		}
		for _, p := range []string{"--session=", "-s="} {
			if strings.HasPrefix(a, p) && openCodeIDRe.MatchString(strings.TrimPrefix(a, p)) {
				return strings.TrimPrefix(a, p)
			}
		}
		if (a == "-s" || a == "--session") && i+1 < len(args) && openCodeIDRe.MatchString(args[i+1]) {
			return args[i+1]
		}
	}
	return ""
}

// non-interactive subcommands never own an office session, even if a
// session id appears in their arguments.
var openCodeNotTUI = map[string]bool{
	"serve": true, "mcp": true, "api": true, "debug": true, "run": true,
	"export": true, "import": true, "upgrade": true, "auth": true,
	"login": true, "logout": true, "models": true, "stats": true, "help": true,
}

type openCodeInfo struct {
	Title   string `json:"title"`
	Outcome string `json:"outcome"`
	Model   struct {
		ID         string `json:"id"`
		ProviderID string `json:"providerID"`
	} `json:"model"` // the one selected now, known before the first reply
	Location struct {
		Directory string `json:"directory"`
	} `json:"location"`
	Time struct {
		Created int64 `json:"created"`
		Updated int64 `json:"updated"`
		Busy    int64 `json:"busy"`
		Idle    int64 `json:"idle"`
	} `json:"time"`
}

// The last answer about each session: when the API is slow for a moment, the
// session must not change character or state.
var openCodeLast sync.Map

func openCodeMeta(o Options, id string) openCodeInfo {
	var resp struct {
		Data openCodeInfo `json:"data"`
	}
	if openCodeGet(o, "/api/session/"+url.PathEscape(id), &resp) != nil {
		if last, ok := openCodeLast.Load(id); ok {
			return last.(openCodeInfo)
		}
		return openCodeInfo{}
	}
	openCodeLast.Store(id, resp.Data)
	return resp.Data
}

func opencodeSessions(o Options, now time.Time) []Session {
	o.defaults()
	if o.OpenCodeDir == "" || o.OpenCodeDir == "-" {
		return nil
	}
	dirs, _ := os.ReadDir(o.ProcDir)
	var out []Session
	seen := map[string]bool{}
	for _, d := range dirs {
		pid, err := strconv.Atoi(d.Name())
		if err != nil || pid <= 0 {
			continue
		}
		dir := filepath.Join(o.ProcDir, d.Name())
		raw, err := os.ReadFile(filepath.Join(dir, "cmdline"))
		if err != nil || len(raw) == 0 {
			continue
		}
		args := strings.Split(strings.TrimRight(string(raw), "\x00"), "\x00")
		if len(args) == 0 || filepath.Base(args[0]) != "opencode" {
			continue
		}
		if len(args) > 1 && openCodeNotTUI[args[1]] {
			continue
		}
		id := openCodeSessionArg(args[1:])
		if id == "" || seen[id] {
			continue
		}
		stat, err := os.ReadFile(filepath.Join(dir, "stat"))
		if err != nil {
			continue
		}
		s := string(stat)
		i := strings.LastIndexByte(s, ')')
		if i < 0 {
			continue
		}
		fields := strings.Fields(s[i+1:])
		// fields start at field 3 (state): tty_nr is field 7 (index 4).
		if len(fields) < 5 || fields[0] == "Z" || fields[0] == "X" || fields[4] == "0" {
			continue // no controlling terminal: a background helper
		}
		seen[id] = true
		info := openCodeMeta(o, id)
		cwd := info.Location.Directory
		if cwd == "" {
			cwd, _ = os.Readlink(filepath.Join(dir, "cwd"))
		}
		out = append(out, Session{
			SessionID: id, PID: pid, Cwd: cwd,
			Provider: "opencode", Transcript: "",
		})
	}
	return out
}

func opencodeAgent(o Options, s Session, now time.Time) Agent {
	project := filepath.Base(s.Cwd)
	if s.Cwd == "" || project == "." || project == "/" {
		project = "opencode"
	}
	suffix := s.SessionID
	if len(suffix) > 6 {
		suffix = suffix[len(suffix)-6:]
	}
	a := Agent{
		SessionID: s.SessionID, Name: "OpenCode-" + suffix, Project: project, Cwd: s.Cwd,
		PID: s.PID, Provider: "opencode", AgentType: "opencode", State: Idle,
	}
	if svc, ok := openCodeServiceInfo(o); ok {
		a.Version = sanitizeShort(svc.version)
	} else if resp := openCodeVersion(o); resp != "" {
		a.Version = sanitizeShort(resp)
	}
	info := openCodeMeta(o, s.SessionID)
	a.Brain = brainOf(info.Model.ProviderID + "/" + info.Model.ID)
	if info.Location.Directory != "" && a.Cwd == "" {
		a.Cwd = info.Location.Directory
		project = filepath.Base(a.Cwd)
		a.Project = project
	}
	idleAt := msTime(info.Time.Idle)
	if idleAt.IsZero() {
		idleAt = msTime(info.Time.Updated)
	}
	if idleAt.IsZero() {
		idleAt = now
	}
	a.Since = idleAt

	// Sessions currently running a turn (foreground drain owned by the server).
	var active struct {
		Data map[string]struct {
			Type string `json:"type"`
		} `json:"data"`
	}
	act, isActive := false, false
	if openCodeGet(o, "/api/session/active", &active) == nil {
		_, isActive = active.Data[s.SessionID]
	}
	if isActive {
		a.State = Thinking
		if info.Time.Busy > 0 {
			a.Since = msTime(info.Time.Busy)
		}
		if t, ok := openCodeLatestTool(o, s.SessionID); ok {
			name, delegating := openCodeToolName(t.Name)
			if delegating {
				a.State, a.Tool = Delegating, name
			} else {
				a.State, a.Tool = Working, name
			}
			a.File = openCodeFilePath(t.Input)
			if t.Status == "waiting" || t.Status == "pending" {
				a.State, a.WaitingFor = Waiting, "permission"
			}
			if ts := t.Time; !ts.IsZero() {
				a.Since = ts
			}
		}
		_ = act
		return a
	}
	if a.State == Idle && info.Outcome != "" && info.Outcome != "succeeded" && now.Sub(a.Since) < o.ErrorFor {
		a.State = Error
	}
	if a.State == Idle && now.Sub(a.Since) > o.SleepAfter {
		a.State = Sleeping
	}
	return a
}

func openCodeVersion(o Options) string {
	var info struct {
		Version string `json:"version"`
	}
	if openCodeGet(o, "/api/info", &info) != nil {
		return ""
	}
	return info.Version
}

type openCodeToolState struct {
	Name   string
	Status string
	Input  json.RawMessage
	Time   time.Time
}

// openCodeLatestTool looks at the newest assistant message for a tool call
// that is still running or waiting for permission.
func openCodeLatestTool(o Options, id string) (openCodeToolState, bool) {
	var resp struct {
		Data []openCodeMsg `json:"data"`
	}
	if openCodeGet(o, "/api/session/"+url.PathEscape(id)+"/message?limit=2&order=desc", &resp) != nil {
		return openCodeToolState{}, false
	}
	for _, m := range resp.Data {
		if m.Type != "assistant" {
			continue
		}
		for i := len(m.Content) - 1; i >= 0; i-- {
			c := m.Content[i]
			if c.Type != "tool" {
				continue
			}
			if c.State.Status == "running" || c.State.Status == "waiting" || c.State.Status == "pending" {
				return openCodeToolState{Name: c.Name, Status: c.State.Status, Input: c.State.Input, Time: msTime(c.Time.Created)}, true
			}
		}
		return openCodeToolState{}, false
	}
	return openCodeToolState{}, false
}

func openCodeToolName(n string) (name string, delegating bool) {
	switch strings.ToLower(n) {
	case "shell", "bash":
		return "Bash", false
	case "read":
		return "Read", false
	case "write":
		return "Write", false
	case "edit", "patch", "multiedit", "apply_patch":
		return "Edit", false
	case "grep":
		return "Grep", false
	case "glob", "list":
		return "Glob", false
	case "webfetch":
		return "WebFetch", false
	case "websearch":
		return "WebSearch", false
	case "task", "agent":
		return "Agent", true
	case "todowrite", "todoread":
		return "TodoWrite", false
	case "question":
		return "AskUserQuestion", false
	}
	if slugName.MatchString(n) {
		return n, false
	}
	return "Tool", false
}

func openCodeFilePath(raw json.RawMessage) string {
	var in map[string]any
	if json.Unmarshal(raw, &in) != nil {
		return ""
	}
	for _, k := range []string{"path", "filePath", "file_path"} {
		if v, ok := in[k].(string); ok && v != "" {
			return v
		}
	}
	return ""
}

type openCodeMsg struct {
	ID      string `json:"id"`
	Type    string `json:"type"`
	Text    string `json:"text"`
	Summary string `json:"summary"`
	Time    struct {
		Created int64 `json:"created"`
	} `json:"time"`
	Model struct {
		ID         string `json:"id"`
		ProviderID string `json:"providerID"`
	} `json:"model"`
	Content []struct {
		Type string `json:"type"`
		Text string `json:"text"`
		ID   string `json:"id"`
		Name string `json:"name"`
		Time struct {
			Created int64 `json:"created"`
		} `json:"time"`
		State struct {
			Status  string          `json:"status"`
			Input   json.RawMessage `json:"input"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
			Metadata struct {
				Exit   *int   `json:"exit"`
				Status string `json:"status"`
			} `json:"metadata"`
		} `json:"state"`
	} `json:"content"`
}

// OpenCodeConversation reads a session's messages from the local API and
// converts them into the same feed as the Claude/Codex transcripts.
func OpenCodeConversation(o Options, id string, max int) []Message {
	if max <= 0 {
		max = 160
	}
	var resp struct {
		Data []openCodeMsg `json:"data"`
	}
	if openCodeGet(o, "/api/session/"+url.PathEscape(id)+"/message?limit="+strconv.Itoa(max)+"&order=desc", &resp) != nil {
		return nil
	}
	var out []Message
	for i := len(resp.Data) - 1; i >= 0; i-- {
		m := resp.Data[i]
		at := msTime(m.Time.Created)
		switch m.Type {
		case "user":
			if t := strings.TrimSpace(m.Text); t != "" {
				out = append(out, Message{Role: "user", Text: clip(t, maxText), Time: at})
			}
		case "assistant":
			for _, c := range m.Content {
				switch c.Type {
				case "text":
					if t := strings.TrimSpace(c.Text); t != "" {
						out = append(out, Message{Role: "assistant", Text: clip(t, maxText), Model: m.Model.ID, Time: at})
					}
				case "tool":
					name, _ := openCodeToolName(c.Name)
					out = append(out, Message{Role: "tool", Tool: name, ID: c.ID, Text: clip(toolSummary(c.State.Input), 400), Input: toolInput(c.State.Input), Time: at})
					if c.State.Status == "running" || c.State.Status == "pending" || c.State.Status == "waiting" {
						continue
					}
					var b strings.Builder
					for _, part := range c.State.Content {
						if part.Type == "text" {
							b.WriteString(part.Text)
						} else if part.Type == "image" {
							b.WriteString("[image]")
						}
					}
					errOut := c.State.Status == "error" || (c.State.Metadata.Exit != nil && *c.State.Metadata.Exit != 0)
					out = append(out, Message{Role: "result", Ref: c.ID, Text: clip(strings.TrimSpace(b.String()), maxResult), Error: errOut, Time: at})
				}
			}
		case "compaction":
			if t := strings.TrimSpace(m.Summary); t != "" {
				out = append(out, Message{Role: "compact", Text: clip(t, maxText), Time: at})
			}
		}
	}
	if len(out) > max {
		out = out[len(out)-max:]
	}
	return out
}
