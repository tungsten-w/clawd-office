package claudestate

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Conversation access is opt-in and token-protected (package talk): unlike
// Scan, these functions do return prompt and reply text.

// Session is one live Claude Code session, as needed to talk to it.
type Session struct {
	attached     time.Time
	codexTUI     bool
	appServerPID int
	NoTerminal   bool
	shared       bool   // its process may serve other sessions, or was only guessed
	run          bool   // a one-shot "opencode run"
	model        string // of the run
	Provider     string // "opencode" when backed by the OpenCode API, "antigravity", "" for Claude/Codex
	Version      string
	SessionID    string
	PID          int
	Cwd          string
	Transcript   string // path of the .jsonl, "" if not found
}

// IsClaude: Claude Code runs it, not Codex, OpenCode or Antigravity.
func (s Session) IsClaude() bool {
	return s.Provider == "" && !strings.HasPrefix(s.SessionID, "codex-")
}

// Alone tells whether the process of s runs this session and nothing else:
// ending one ends the other.
func (s Session) Alone() bool { return s.PID > 1 && !s.shared }

// FindSession returns the live session with this id.
func FindSession(opts Options, id string) (Session, bool) {
	opts.defaults()
	if strings.HasPrefix(id, "ses_") || strings.HasPrefix(id, "run-") {
		for _, s := range opencodeSessions(opts, time.Now()) {
			if s.SessionID == id {
				return s, true
			}
		}
		return Session{}, false
	}
	if strings.HasPrefix(id, agyPrefix) {
		for _, s := range agySessions(opts) {
			if s.SessionID == id {
				return s, true
			}
		}
		return Session{}, false
	}
	if strings.HasPrefix(id, "codex-") {
		for _, s := range codexSessions(opts, time.Now()) {
			if s.SessionID == id {
				return s, true
			}
		}
		return Session{}, false
	}
	entries, err := os.ReadDir(filepath.Join(opts.ClaudeDir, "sessions"))
	if err != nil {
		return Session{}, false
	}
	for _, e := range entries {
		if e.IsDir() || !sessionName.MatchString(e.Name()) {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(opts.ClaudeDir, "sessions", e.Name()))
		if err != nil {
			continue
		}
		var sf sessionFile
		if json.Unmarshal(raw, &sf) != nil || sf.SessionID != id || sf.PID == 0 {
			continue
		}
		if !alive(opts.ProcDir, sf.PID, sf.ProcStart) {
			continue
		}
		return Session{SessionID: sf.SessionID, PID: sf.PID, Cwd: sf.Cwd, Transcript: transcriptPath(opts, sf)}, true
	}
	return seatSession(opts, id)
}

var seatID = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)

// seatSession is a member of a swarm on Codex or OpenCode: it can be read, not
// typed into.
func seatSession(o Options, id string) (Session, bool) {
	if o.SeatsDir == "" || !seatID.MatchString(id) {
		return Session{}, false
	}
	path := filepath.Join(o.SeatsDir, id+".jsonl")
	st, err := os.Stat(path)
	if err != nil || !st.Mode().IsRegular() || time.Since(st.ModTime()) > 30*time.Minute {
		return Session{}, false
	}
	return Session{SessionID: id, Transcript: path, NoTerminal: true}, true
}

// SessionPIDs maps the process of every live session to its session id.
func SessionPIDs(opts Options) map[int]string {
	opts.defaults()
	out := map[int]string{}
	entries, _ := os.ReadDir(filepath.Join(opts.ClaudeDir, "sessions"))
	for _, e := range entries {
		if e.IsDir() || !sessionName.MatchString(e.Name()) {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(opts.ClaudeDir, "sessions", e.Name()))
		var sf sessionFile
		if err == nil && json.Unmarshal(raw, &sf) == nil && sf.PID != 0 && sf.SessionID != "" && alive(opts.ProcDir, sf.PID, sf.ProcStart) {
			out[sf.PID] = sf.SessionID
		}
	}
	now := time.Now()
	for _, s := range append(codexSessions(opts, now), opencodeSessions(opts, now)...) {
		out[s.PID] = s.SessionID
	}
	for _, s := range agySessions(opts) {
		out[s.PID] = s.SessionID
	}
	return out
}

// ParentPID returns the parent of pid (0 if unknown), from /proc/<pid>/stat.
func ParentPID(opts Options, pid int) int {
	opts.defaults()
	raw, err := os.ReadFile(filepath.Join(opts.ProcDir, strconv.Itoa(pid), "stat"))
	if err != nil {
		return 0
	}
	s := string(raw)
	i := strings.LastIndexByte(s, ')')
	if i < 0 {
		return 0
	}
	f := strings.Fields(s[i+1:]) // state, ppid, ...
	if len(f) < 2 {
		return 0
	}
	n, _ := strconv.Atoi(f[1])
	return n
}

// Message is one line of the conversation feed.
type Message struct {
	Role string `json:"role"` // user, assistant, tool, result, shell (a "!" command typed by the user), output (of a "/" command), compact
	Text string `json:"text,omitempty"`
	Tool string `json:"tool,omitempty"`
	// ID (tool) and Ref (result) pair a tool call with its result.
	ID  string `json:"id,omitempty"`
	Ref string `json:"ref,omitempty"`
	// Input: the tool call's arguments, trimmed (long text becomes a line
	// count), so the page can say in words what the tool does.
	Input map[string]any `json:"input,omitempty"`
	Error bool           `json:"error,omitempty"`
	Model string         `json:"model,omitempty"` // assistant
	Time  time.Time      `json:"time"`
}

const (
	maxText   = 6000
	maxResult = 2000
	maxDiff   = 1500
)

// Conversation returns the last max messages of a transcript (reading its
// last tailBytes). Thinking blocks and harness-injected records are skipped.
func Conversation(path string, tailBytes int64, max int) []Message {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	size, _ := f.Seek(0, 2)
	start := size - tailBytes
	if start < 0 {
		start = 0
	}
	f.Seek(start, 0)
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 1<<20), 32<<20)
	if start > 0 {
		sc.Scan() // partial first line
	}
	var out []Message
	parse := parseMessages
	if rolloutName.MatchString(filepath.Base(path)) {
		parse = codexMessages
	} else if filepath.Base(path) == "transcript.jsonl" {
		parse = agyMessages
	} else if strings.HasPrefix(filepath.Base(path), "agent-") { // a subagent: all of it is a side chain
		parse = func(line []byte) []Message {
			return parseMessages(bytes.Replace(line, []byte(`"isSidechain":true`), []byte(`"isSidechain":false`), 1))
		}
	}
	for sc.Scan() {
		out = append(out, parse(sc.Bytes())...)
	}
	// A recording is written in the transcript of Codex: a few minutes of it
	// push everything else out of the tail.
	if start > 0 && len(out) < 8 && tailBytes < codexWide && rolloutName.MatchString(filepath.Base(path)) {
		return Conversation(path, codexWide, max)
	}
	if len(out) > max {
		out = out[len(out)-max:]
	}
	return out
}

const codexWide = 12 << 20

type convRecord struct {
	Type        string    `json:"type"`
	Timestamp   time.Time `json:"timestamp"`
	IsSidechain bool      `json:"isSidechain"`
	IsMeta      bool      `json:"isMeta"`
	IsCompact   bool      `json:"isCompactSummary"`
	Subtype     string    `json:"subtype"`
	Content     string    `json:"content"` // of a system record
	Message     *struct {
		Model   string          `json:"model"`
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	// A prompt typed while Claude was working is not a "user" record.
	Attachment *struct {
		Type   string          `json:"type"`
		Mode   string          `json:"commandMode"`
		Prompt json.RawMessage `json:"prompt"`
		Origin struct {
			Kind string `json:"kind"`
		} `json:"origin"`
	} `json:"attachment"`
}

type convBlock struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	ID        string          `json:"id"`
	ToolUseID string          `json:"tool_use_id"`
	Name      string          `json:"name"`
	IsError   bool            `json:"is_error"`
	Input     json.RawMessage `json:"input"`
	Content   json.RawMessage `json:"content"`
}

func parseMessages(line []byte) []Message {
	if bytes.Contains(line, []byte(`"queued_command"`)) {
		if m := queuedPrompt(line); m != nil {
			return m
		}
	}
	if bytes.Contains(line, []byte(`"local_command"`)) {
		if m := localCommand(line); m != nil {
			return m
		}
	}
	if !bytes.Contains(line, []byte(`"type":"assistant"`)) && !bytes.Contains(line, []byte(`"type":"user"`)) {
		return nil
	}
	var rec convRecord
	if json.Unmarshal(line, &rec) != nil || rec.IsSidechain || rec.IsMeta || rec.Message == nil {
		return nil
	}
	if rec.Type != "user" && rec.Type != "assistant" {
		return nil
	}
	var s string
	if json.Unmarshal(rec.Message.Content, &s) == nil {
		if rec.Type != "user" {
			return []Message{{Role: "assistant", Text: clip(s, maxText), Time: rec.Timestamp}}
		}
		return userMessages(s, rec.IsCompact, rec.Timestamp)
	}
	var blocks []convBlock
	if json.Unmarshal(rec.Message.Content, &blocks) != nil {
		return nil
	}
	var out []Message
	for _, b := range blocks {
		switch b.Type {
		case "text":
			if rec.Type == "assistant" {
				if t := strings.TrimSpace(b.Text); t != "" {
					out = append(out, Message{Role: "assistant", Text: clip(t, maxText), Model: rec.Message.Model, Time: rec.Timestamp})
				}
			} else {
				out = append(out, userMessages(b.Text, rec.IsCompact, rec.Timestamp)...)
			}
		case "tool_use":
			out = append(out, Message{Role: "tool", Tool: b.Name, ID: b.ID, Text: clip(toolSummary(b.Input), 400), Input: toolInput(b.Input), Time: rec.Timestamp})
		case "tool_result":
			out = append(out, Message{Role: "result", Ref: b.ToolUseID, Text: clip(resultText(b.Content), maxResult), Error: b.IsError, Time: rec.Timestamp})
		}
	}
	return out
}

var ansiRe = regexp.MustCompile("\x1b\\[[0-9;?]*[ -/]*[@-~]")

// localCommand reads a "/" command that Claude Code handled itself, and
// what it answered.
func localCommand(line []byte) []Message {
	var rec convRecord
	if json.Unmarshal(line, &rec) != nil || rec.Type != "system" || rec.Subtype != "local_command" || rec.IsSidechain {
		return nil
	}
	s := strings.TrimSpace(rec.Content)
	for _, tag := range []string{"local-command-stdout", "local-command-stderr"} {
		if strings.HasPrefix(s, "<"+tag+">") {
			txt := strings.Trim(ansiRe.ReplaceAllString(between(s, "<"+tag+">", "</"+tag+">"), ""), "\n ")
			if txt == "" {
				return nil
			}
			return []Message{{Role: "output", Text: clip(txt, maxText), Error: strings.HasSuffix(tag, "err"), Time: rec.Timestamp}}
		}
	}
	return userMessages(s, false, rec.Timestamp)
}

// queuedPrompt reads a prompt the user sent while Claude was busy. Only
// human prompts: task notifications and messages of other agents are not.
func queuedPrompt(line []byte) []Message {
	var rec convRecord
	if json.Unmarshal(line, &rec) != nil || rec.Type != "attachment" || rec.IsSidechain || rec.IsMeta || rec.Attachment == nil {
		return nil
	}
	a := rec.Attachment
	if a.Type != "queued_command" || a.Mode != "prompt" || a.Origin.Kind != "human" {
		return nil
	}
	return userMessages(resultText(a.Prompt), false, rec.Timestamp)
}

// userMessages turns one user text into feed lines: a "!" shell command and
// its output, a compaction summary, or a plain prompt.
func userMessages(s string, compact bool, at time.Time) []Message {
	s = strings.TrimSpace(s)
	if compact || strings.HasPrefix(s, "This session is being continued from a previous conversation") {
		return []Message{{Role: "compact", Text: clip(s, maxText), Time: at}}
	}
	if strings.HasPrefix(s, "<bash-input>") {
		return []Message{{Role: "shell", Text: clip(between(s, "<bash-input>", "</bash-input>"), 400), Time: at}}
	}
	if strings.HasPrefix(s, "<bash-stdout>") || strings.HasPrefix(s, "<bash-stderr>") {
		out := strings.TrimSpace(between(s, "<bash-stdout>", "</bash-stdout>"))
		errOut := strings.TrimSpace(between(s, "<bash-stderr>", "</bash-stderr>"))
		txt := strings.TrimSpace(out + "\n" + errOut)
		return []Message{{Role: "result", Ref: "shell", Text: clip(txt, maxResult), Error: errOut != "", Time: at}}
	}
	if t := userText(s); t != "" {
		return []Message{{Role: "user", Text: t, Time: at}}
	}
	return nil
}

// toolInput keeps a tool call's arguments in a small, display-ready form:
// short strings as they are, long text fields replaced by their line count,
// to-do lists kept (status + text), anything else dropped.
func toolInput(raw json.RawMessage) map[string]any {
	var in map[string]any
	if json.Unmarshal(raw, &in) != nil || len(in) == 0 {
		return nil
	}
	out := map[string]any{}
	for k, v := range in {
		switch k {
		case "content", "old_string", "new_string", "new_source", "plan":
			if str, ok := v.(string); ok {
				out[k+"_lines"] = strings.Count(str, "\n") + 1
				if k != "plan" {
					out[k] = clip(str, maxDiff)
				}
				if k == "plan" {
					out[k] = clip(str, 1500)
				}
			}
			continue
		case "edits":
			if arr, ok := v.([]any); ok {
				out["edits"] = len(arr)
			}
			continue
		case "todos":
			if arr, ok := v.([]any); ok {
				var todos []map[string]string
				for _, it := range arr {
					if m, ok := it.(map[string]any); ok {
						c, _ := m["content"].(string)
						st, _ := m["status"].(string)
						todos = append(todos, map[string]string{"content": clip(c, 160), "status": st})
					}
				}
				out["todos"] = todos
			}
			continue
		case "questions":
			if arr, ok := v.([]any); ok && len(arr) > 0 {
				if m, ok := arr[0].(map[string]any); ok {
					if q, ok := m["question"].(string); ok {
						out["question"] = clip(q, 300)
					}
				}
			}
			continue
		}
		switch x := v.(type) {
		case string:
			out[k] = clip(x, 600)
		case float64, bool:
			out[k] = x
		}
		if len(out) >= 16 {
			break
		}
	}
	return out
}

// userText drops harness wrappers (system reminders, local command output)
// and turns "<command-name>/x</command-name>…" into "/x …".
func userText(s string) string {
	s = strings.TrimSpace(s)
	switch {
	case s == "", strings.HasPrefix(s, "<system-reminder>"), strings.HasPrefix(s, "<local-command-"), strings.HasPrefix(s, "<task-notification>"), strings.HasPrefix(s, "Caveat: The messages below"):
		return ""
	case strings.HasPrefix(s, "[Request interrupted"):
		return "⏹ interrompu"
	}
	if strings.Contains(s, "<command-name>") {
		name := between(s, "<command-name>", "</command-name>")
		args := between(s, "<command-args>", "</command-args>")
		return strings.TrimSpace(name + " " + clip(args, 400))
	}
	return clip(s, maxText)
}

func between(s, a, b string) string {
	i := strings.Index(s, a)
	if i < 0 {
		return ""
	}
	s = s[i+len(a):]
	if j := strings.Index(s, b); j >= 0 {
		return s[:j]
	}
	return s
}

// toolSummary picks the one input field that says what the tool does.
func toolSummary(raw json.RawMessage) string {
	var in map[string]any
	if json.Unmarshal(raw, &in) != nil {
		return ""
	}
	for _, k := range []string{"command", "file_path", "notebook_path", "pattern", "url", "query", "description", "path", "prompt", "skill"} {
		if v, ok := in[k].(string); ok && v != "" {
			return v
		}
	}
	return ""
}

func resultText(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return strings.TrimSpace(s)
	}
	var parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &parts) != nil {
		return ""
	}
	var b strings.Builder
	for _, p := range parts {
		if p.Type == "text" {
			b.WriteString(p.Text)
		} else if p.Type == "image" {
			b.WriteString("[image]")
		}
	}
	return strings.TrimSpace(b.String())
}

func clip(s string, n int) string {
	if len(s) <= n {
		return s
	}
	// Do not cut a UTF-8 sequence in half.
	for n > 0 && n < len(s) && s[n]&0xC0 == 0x80 {
		n--
	}
	return s[:n] + "…"
}

// Only the authenticated feed decodes message content. Ignore system,
// developer, reasoning, context injection and duplicate event_msg records.
func codexMessages(line []byte) []Message {
	var r struct {
		Type      string
		Timestamp time.Time
		Payload   struct {
			Type, Role, Name, Status, Arguments string
			CallID                              string `json:"call_id"`
			Content                             []struct{ Type, Text string }
			Output                              json.RawMessage
		}
	}
	if json.Unmarshal(line, &r) != nil || r.Type != "response_item" {
		return nil
	}
	p := r.Payload
	m := Message{Time: r.Timestamp}
	switch p.Type {
	case "message":
		if p.Role != "user" && p.Role != "assistant" {
			return nil
		}
		m.Role = p.Role
		var parts []string
		for _, c := range p.Content {
			if c.Type == "input_audio" && p.Role == "user" {
				parts = append(parts, VoiceShown)
				continue
			}
			if c.Type != "input_text" && c.Type != "output_text" {
				continue
			}
			t := strings.TrimSpace(voiceAsked.ReplaceAllString(c.Text, VoiceShown))
			if t == "" || (p.Role == "user" && (strings.HasPrefix(t, "<") || strings.HasPrefix(t, "# AGENTS.md instructions"))) {
				continue
			}
			parts = append(parts, t)
		}
		if len(parts) == 0 {
			return nil
		}
		m.Text = clip(strings.Join(parts, "\n"), maxText)
	case "function_call", "custom_tool_call":
		m.Role, m.ID, m.Tool = "tool", p.CallID, p.Name
		m.Input = toolInput(json.RawMessage(p.Arguments))
	case "function_call_output", "custom_tool_call_output":
		m.Role, m.Ref, m.Error = "result", p.CallID, p.Status == "failed"
		m.Text = clip(resultText(p.Output), maxResult)
	default:
		return nil
	}
	return []Message{m}
}
