package claudestate

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Gemini runs in Google's Antigravity CLI, `agy`. Under AgyDir each
// conversation has a lock, presence/<id>.lock, held by its terminal while it is
// open, and a log, brain/<id>/.system_generated/logs/transcript.jsonl. A new
// conversation gets both at its first request. Everything here is read-only.

const agyPrefix = "agy-"

func agyTranscript(o Options, id string) string {
	return filepath.Join(o.AgyDir, "brain", id, ".system_generated", "logs", "transcript.jsonl")
}

func (o Options) agyOff() bool { return o.AgyDir == "" || o.AgyDir == "-" }

func agySessions(o Options) []Session {
	o.defaults()
	if o.agyOff() {
		return nil
	}
	var out []Session
	for id, pid := range agyLocked(o) {
		dir := filepath.Join(o.ProcDir, strconv.Itoa(pid))
		f := statFields(dir)
		if len(f) < 20 || f[0] == "Z" || f[0] == "X" {
			continue
		}
		cwd := agyCwd(o, id, dir)
		// Without a terminal: "agy --print", or the shared server of agy.
		none := f[4] == "0"
		out = append(out, Session{SessionID: agyPrefix + id, PID: pid, Cwd: cwd, Provider: "antigravity",
			Transcript: agyTranscript(o, id), NoTerminal: none, shared: none})
	}
	return out
}

// The folder of each conversation: agy only notes the last one held in a folder.
var agyCwds sync.Map

func agyCwd(o Options, id, proc string) string {
	if cwd, err := os.Readlink(filepath.Join(proc, "cwd")); err == nil {
		return cwd
	}
	// The hardened service cannot read that link.
	if v, ok := agyCwds.Load(id); ok {
		return v.(string)
	}
	cwd := agyFolders(o)[id]
	if cwd != "" {
		agyCwds.Store(id, cwd)
	}
	return cwd
}

// statFields are those of /proc/<pid>/stat from the third one, the state.
func statFields(dir string) []string {
	raw, _ := os.ReadFile(filepath.Join(dir, "stat"))
	s := string(raw)
	return strings.Fields(s[strings.LastIndexByte(s, ')')+1:])
}

type agyRecord struct {
	Step    int       `json:"step_index"`
	Type    string    `json:"type"`
	Status  string    `json:"status"`
	Created time.Time `json:"created_at"`
	Model   string    `json:"model"`
	Content string    `json:"content"`
	Error   string    `json:"error"`
	Calls   []agyCall `json:"tool_calls"`
}

type agyCall struct {
	Name string                     `json:"name"`
	Args map[string]json.RawMessage `json:"args"`
}

var mcpName = regexp.MustCompile(`^mcp__[A-Za-z0-9_-]{1,40}__[A-Za-z0-9_-]{1,60}$`)

// tool gives a call the names the office knows, those of Claude Code.
func (c agyCall) tool() (name string, input json.RawMessage) {
	switch c.Name {
	case "run_command":
		name = "Bash"
	case "read_file", "view_file":
		name = "Read"
	case "write_file", "write_to_file":
		name = "Write"
	case "edit_file", "replace_file_content", "multi_replace_file_content":
		name = "Edit"
	case "grep_search":
		name = "Grep"
	case "find_by_name", "list_dir":
		name = "Glob"
	case "search_web":
		name = "WebSearch"
	case "read_url_content":
		name = "WebFetch"
	case "invoke_subagent":
		name = "Agent"
	case "ask_question":
		name = "AskUserQuestion"
	case "call_mcp_tool":
		part := func(k string) (s string) {
			json.Unmarshal(c.Args[k], &s)
			return strings.Trim(s, `"`)
		}
		if name = "mcp__" + part("ServerName") + "__" + part("ToolName"); !mcpName.MatchString(name) {
			name = "Tool"
		}
	default:
		if name = "Tool"; slugName.MatchString(c.Name) {
			name = c.Name
		}
	}
	in := map[string]any{}
	for k, raw := range c.Args {
		var v any
		if json.Unmarshal(raw, &v) != nil {
			continue
		}
		if s, ok := v.(string); ok { // most values are JSON again, in a string
			var inner any
			if json.Unmarshal([]byte(s), &inner) == nil {
				v = inner
			}
		}
		switch k {
		case "CommandLine":
			k = "command"
		case "Path", "AbsolutePath", "TargetFile":
			k = "file_path"
		case "Content", "CodeContent":
			k = "content"
		case "Target", "TargetContent":
			k = "old_string"
		case "Replacement", "ReplacementContent":
			k = "new_string"
		case "Prompt":
			k = "prompt"
		case "Url":
			k = "url"
		case "toolSummary":
			k = "description"
		}
		in[k] = v
	}
	input, _ = json.Marshal(in)
	return name, input
}

// agyInfo is where the end of a transcript leaves the session.
type agyInfo struct {
	model string
	busy  bool
	calls []agyCall // still without a result
	at    time.Time // of the last record
	err   bool      // the last record is an error of the model
}

func readAgy(path string, tailBytes int64) (x agyInfo) {
	eachLine(path, tailBytes, func(line []byte) {
		var r agyRecord
		if json.Unmarshal(line, &r) != nil {
			return
		}
		x.at, x.err = r.Created, false
		switch r.Type {
		case "USER_INPUT":
			x.busy, x.calls = true, nil
		case "PLANNER_RESPONSE":
			if r.Model != "" {
				x.model = r.Model
			}
			x.calls, x.busy = r.Calls, len(r.Calls) > 0
		case "GENERIC":
			if len(x.calls) > 0 {
				x.calls = x.calls[1:]
			}
			if r.Status == "CANCELED" { // by the user: the turn is over
				x.busy, x.calls = false, nil
			}
		case "SYSTEM_MESSAGE": // a background task ended: it goes on
			x.busy = true
		case "ERROR_MESSAGE":
			x.err = true
		}
	})
	return x
}

const (
	agyAsks   = 4 * time.Second // a tool that has not started by then waits for a permission
	agyMCP    = time.Minute     // the same for an MCP tool, whose start cannot be seen
	agySilent = 3 * time.Minute // a cancelled answer leaves no trace but silence
)

func agyAgent(o Options, s Session, now time.Time) Agent {
	project := filepath.Base(s.Cwd)
	if s.Cwd == "" || project == "/" {
		project = "gemini"
	}
	a := Agent{SessionID: s.SessionID, Name: "Gemini-" + s.SessionID[len(s.SessionID)-6:], Project: project, Cwd: s.Cwd,
		PID: s.PID, Provider: "antigravity", AgentType: "antigravity", State: Idle}
	x := readAgy(s.Transcript, o.TailBytes)
	a.Brain, a.Since = brainOf(x.model), x.at.UTC()
	if x.at.IsZero() {
		a.Since = now.UTC().Truncate(time.Second)
	}
	quiet := now.Sub(x.at)
	switch {
	case x.err && quiet < o.ErrorFor:
		a.State = Error
	case x.busy && len(x.calls) > 0:
		name, input := x.calls[0].tool()
		a.State, a.Tool, a.File = Working, name, openCodeFilePath(input)
		switch {
		case name == "AskUserQuestion":
			a.State, a.WaitingFor = Waiting, "question"
		case isDelegation(name):
			a.State = Delegating
		case quiet < agyAsks:
		case strings.HasPrefix(name, "mcp__") && quiet > agyMCP, name == "Read" || name == "Write" || name == "Edit", name == "Bash" && !startedSince(o, s.PID, x.at):
			a.State, a.WaitingFor = Waiting, "permission"
		}
	case x.busy && quiet < agySilent:
		a.State = Thinking
	case quiet > o.SleepAfter && !x.at.IsZero():
		a.State = Sleeping
	}
	return a
}

// startedSince: does a process started after t run below pid?
func startedSince(o Options, pid int, t time.Time) bool {
	dirs, _ := os.ReadDir(o.ProcDir)
	parent, ticks := map[int]int{}, map[int]int64{}
	for _, d := range dirs {
		n, err := strconv.Atoi(d.Name())
		if err != nil {
			continue
		}
		if f := statFields(filepath.Join(o.ProcDir, d.Name())); len(f) >= 20 {
			parent[n], _ = strconv.Atoi(f[1])
			ticks[n], _ = strconv.ParseInt(f[19], 10, 64)
		}
	}
	boot, ok := bootTime(o.ProcDir)
	if !ok {
		return true // unknown: at work rather than a false alarm
	}
	for n, at := range ticks {
		// Both clocks are cut to the second.
		if boot.Add(time.Duration(at) * 10 * time.Millisecond).Before(t.Add(-time.Second)) {
			continue
		}
		for p, hops := parent[n], 0; p > 1 && hops < 16; p, hops = parent[p], hops+1 {
			if p == pid {
				return true
			}
		}
	}
	return false
}

func bootTime(proc string) (time.Time, bool) {
	raw, _ := os.ReadFile(filepath.Join(proc, "stat"))
	_, tail, ok := strings.Cut(string(raw), "\nbtime ")
	sec, _, _ := strings.Cut(tail, "\n")
	n, err := strconv.ParseInt(sec, 10, 64)
	return time.Unix(n, 0), ok && err == nil
}

// agyMessages turns a record into feed lines. The results follow their calls
// in the numbering of the steps, which pairs them.
func agyMessages(line []byte) (out []Message) {
	var r agyRecord
	if json.Unmarshal(line, &r) != nil {
		return nil
	}
	switch r.Type {
	case "USER_INPUT":
		text := r.Content
		if strings.Contains(text, "<USER_REQUEST>") {
			text = between(text, "<USER_REQUEST>", "</USER_REQUEST>")
		}
		if text = strings.TrimSpace(text); text != "" {
			out = append(out, Message{Role: "user", Text: clip(text, maxText), Time: r.Created})
		}
	case "PLANNER_RESPONSE":
		if t := strings.TrimSpace(r.Content); t != "" {
			out = append(out, Message{Role: "assistant", Text: clip(t, maxText), Model: r.Model, Time: r.Created})
		}
		for i, c := range r.Calls {
			name, input := c.tool()
			out = append(out, Message{Role: "tool", Tool: name, ID: "step-" + strconv.Itoa(r.Step+1+i), Text: clip(toolSummary(input), 400), Input: toolInput(input), Time: r.Created})
		}
	case "GENERIC":
		lines := strings.Split(r.Content, "\n")
		for len(lines) > 0 && (strings.HasPrefix(lines[0], "Created At: ") || strings.HasPrefix(lines[0], "Completed At: ")) {
			lines = lines[1:]
		}
		out = append(out, Message{Role: "result", Ref: "step-" + strconv.Itoa(r.Step), Text: clip(strings.TrimSpace(strings.Join(lines, "\n")), maxResult), Error: r.Status == "ERROR", Time: r.Created})
	case "ERROR_MESSAGE":
		out = append(out, Message{Role: "output", Text: clip(firstNonEmpty(r.Error, r.Content), maxText), Error: true, Time: r.Created})
	case "CHECKPOINT":
		out = append(out, Message{Role: "compact", Text: clip(r.Content, maxText), Time: r.Created})
	}
	return out
}

// agyAsk is the first request of a conversation: agy gives it no title.
func agyAsk(path string) (ask string) {
	headLines(path, func(line []byte) bool {
		ask = askedIn(agyMessages(line))
		return ask == ""
	})
	return ask
}

// agyFolders tells in which folder each conversation was held. The transcripts
// do not say it.
func agyFolders(o Options) map[string]string {
	out := map[string]string{}
	var last map[string]string // folder -> its last conversation
	b, _ := os.ReadFile(filepath.Join(o.AgyDir, "cache", "last_conversations.json"))
	if json.Unmarshal(b, &last) == nil {
		for dir, id := range last {
			out[id] = dir
		}
	}
	var meta struct {
		Conversations map[string]struct {
			Summary struct{ WorkspaceURIs []string }
		} `json:"conversations"`
	}
	b, _ = os.ReadFile(filepath.Join(o.AgyDir, "cache", "conversation_metadata.json"))
	if json.Unmarshal(b, &meta) == nil {
		for id, c := range meta.Conversations {
			if len(c.Summary.WorkspaceURIs) == 0 {
				continue
			}
			if u, err := url.Parse(c.Summary.WorkspaceURIs[0]); err == nil && u.Scheme == "file" {
				out[id] = u.Path
			}
		}
	}
	eachLine(filepath.Join(o.AgyDir, "history.jsonl"), 1<<20, func(line []byte) {
		var r struct{ Workspace, ConversationID string }
		if json.Unmarshal(line, &r) == nil && r.ConversationID != "" && r.Workspace != "" {
			out[r.ConversationID] = r.Workspace
		}
	})
	return out
}

// agyPast lists the conversations a user can come back to, or only one.
func agyPast(o Options, id string) (out []*Past) {
	if o.agyOff() {
		return nil
	}
	files, _ := filepath.Glob(agyTranscript(o, firstNonEmpty(id, "*")))
	folders := agyFolders(o)
	for _, f := range newest(files, 300) {
		id := filepath.Base(filepath.Dir(filepath.Dir(filepath.Dir(f.path))))
		cwd := folders[id]
		if !seatID.MatchString(id) || !filepath.IsAbs(cwd) {
			continue
		}
		if p := pastFile(f.path, f.st, pastAgy); p != nil {
			q := *p
			q.SessionID, q.Cwd = agyPrefix+id, cwd
			// A subagent never had a lock of its own.
			_, err := os.Stat(filepath.Join(o.AgyDir, "presence", id+".lock"))
			q.Own = err == nil
			out = append(out, &q)
		}
	}
	return out
}

func pastAgy(path string, st os.FileInfo) *Past {
	ask := agyAsk(path)
	if ask == "" {
		return nil
	}
	p := &Past{Agent: "agy", Title: clipTitle(ask), Model: readAgy(path, pastTail).model, Last: st.ModTime(), path: path}
	p.Brain = brainOf(p.Model)
	return p
}
