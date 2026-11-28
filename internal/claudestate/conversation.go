package claudestate

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Conversation access is opt-in and token-protected (package talk): unlike
// Scan, these functions do return prompt and reply text.

// Session is one live Claude Code session, as needed to talk to it.
type Session struct {
	SessionID  string
	PID        int
	Cwd        string
	Transcript string // path of the .jsonl, "" if not found
}

// FindSession returns the live session with this id.
func FindSession(opts Options, id string) (Session, bool) {
	opts.defaults()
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
	return Session{}, false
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
	Role  string    `json:"role"` // user, assistant, tool, result
	Text  string    `json:"text,omitempty"`
	Tool  string    `json:"tool,omitempty"`
	Error bool      `json:"error,omitempty"`
	Time  time.Time `json:"time"`
}

const (
	maxText   = 6000
	maxResult = 600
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
	for sc.Scan() {
		out = append(out, parseMessages(sc.Bytes())...)
	}
	if len(out) > max {
		out = out[len(out)-max:]
	}
	return out
}

type convRecord struct {
	Type        string    `json:"type"`
	Timestamp   time.Time `json:"timestamp"`
	IsSidechain bool      `json:"isSidechain"`
	IsMeta      bool      `json:"isMeta"`
	Message     *struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

type convBlock struct {
	Type    string          `json:"type"`
	Text    string          `json:"text"`
	Name    string          `json:"name"`
	IsError bool            `json:"is_error"`
	Input   json.RawMessage `json:"input"`
	Content json.RawMessage `json:"content"`
}

func parseMessages(line []byte) []Message {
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
		if t := userText(s); t != "" {
			return []Message{{Role: "user", Text: t, Time: rec.Timestamp}}
		}
		return nil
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
					out = append(out, Message{Role: "assistant", Text: clip(t, maxText), Time: rec.Timestamp})
				}
			} else if t := userText(b.Text); t != "" {
				out = append(out, Message{Role: "user", Text: t, Time: rec.Timestamp})
			}
		case "tool_use":
			out = append(out, Message{Role: "tool", Tool: b.Name, Text: clip(toolSummary(b.Input), 400), Time: rec.Timestamp})
		case "tool_result":
			out = append(out, Message{Role: "result", Text: clip(resultText(b.Content), maxResult), Error: b.IsError, Time: rec.Timestamp})
		}
	}
	return out
}

// userText drops harness wrappers (system reminders, local command output)
// and turns "<command-name>/x</command-name>…" into "/x …".
func userText(s string) string {
	s = strings.TrimSpace(s)
	switch {
	case s == "", strings.HasPrefix(s, "<system-reminder>"), strings.HasPrefix(s, "<local-command-"), strings.HasPrefix(s, "<task-notification>"):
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
