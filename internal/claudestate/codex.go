package claudestate

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var patchPath = regexp.MustCompile(`(?m)^\*\*\* (?:Update|Add|Delete) File: ([^\r\n]+)`)
var rolloutName = regexp.MustCompile(`^rollout-.*-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$`)

// Only follow rollouts held open by Codex. Scanning the session archive by
// mtime would resurrect closed chats and evict sleeping agents.
func codexSessions(o Options, now time.Time) []Session {
	if o.CodexDir == "" || o.CodexDir == "-" {
		return nil
	}
	root, err := filepath.EvalSymlinks(filepath.Join(o.CodexDir, "sessions"))
	if err != nil {
		return nil
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return nil
	}
	dirs, _ := os.ReadDir(o.ProcDir)
	var locked map[int][]string
	var pids []int
	var out []Session
	seen := map[string]bool{}
	for _, d := range dirs {
		pid, err := strconv.Atoi(d.Name())
		if err != nil || pid <= 0 {
			continue
		}
		dir := filepath.Join(o.ProcDir, d.Name())
		comm, _ := os.ReadFile(filepath.Join(dir, "comm"))
		if strings.TrimSpace(string(comm)) != "codex" {
			continue
		}
		pids = append(pids, pid)
	}

	for _, pid := range pids {
		dir := filepath.Join(o.ProcDir, strconv.Itoa(pid))
		fds, err := os.ReadDir(filepath.Join(dir, "fd"))
		denied := os.IsPermission(err)
		var paths []string
		for _, fd := range fds {
			path, err := os.Readlink(filepath.Join(dir, "fd", fd.Name()))
			if os.IsPermission(err) {
				denied = true
			}
			if err == nil {
				paths = append(paths, path)
			}
		}
		// A systemd mount namespace can block /proc/PID/fd readlink.
		// Fall back to the kernel's live writer locks, never file age.
		if denied {
			if locked == nil {
				locked = codexLockedPaths(o, root)
			}
			paths = append(paths, locked[pid]...)
		}
		start := len(out)
		for _, path := range paths {
			if !strings.HasPrefix(path, root+string(os.PathSeparator)) {
				continue
			}
			m := rolloutName.FindStringSubmatch(filepath.Base(path))
			if m == nil || seen[m[1]] {
				continue
			}
			real, err := filepath.EvalSymlinks(path)
			if err != nil || real != path {
				continue
			}
			s, ok := codexMeta(path, m[1], pid, now)
			if !ok {
				continue
			}
			seen[m[1]] = true
			out = append(out, s)
		}
		if len(out)-start > 1 {
			for i := start; i < len(out); i++ {
				out[i].NoTerminal, out[i].shared = true, true
			}
		}
	}
	return codexTerminals(o, pids, out)
}

func codexMeta(path, id string, pid int, now time.Time) (Session, bool) {
	f, err := os.Open(path)
	if err != nil {
		return Session{}, false
	}
	defer f.Close()
	var meta struct {
		Type    string
		Payload struct {
			ID, Cwd, Originator string
			Timestamp           time.Time
			Version             string `json:"cli_version"`
			ThreadSource        string `json:"thread_source"`
			Source              json.RawMessage
		}
	}
	if json.NewDecoder(io.LimitReader(f, 2<<20)).Decode(&meta) != nil || meta.Type != "session_meta" || meta.Payload.ID != id || !filepath.IsAbs(meta.Payload.Cwd) {
		return Session{}, false
	}
	// App-server keeps writer locks for cached conversations and internal
	// approval reviewers. These are not independent user sessions.
	var source string
	if len(meta.Payload.Source) > 0 && json.Unmarshal(meta.Payload.Source, &source) != nil {
		return Session{}, false
	}
	if kind := meta.Payload.ThreadSource; kind != "" && kind != "user" {
		return Session{}, false
	}
	if source == "subagent" || source == "guardian_review" {
		return Session{}, false
	}
	if source == "vscode" || source == "appServer" {
		st, err := f.Stat()
		if err != nil || now.Sub(st.ModTime()) > 30*time.Minute {
			return Session{}, false
		}
	}
	return Session{
		codexTUI:  meta.Payload.Originator == "codex-tui" && source != "cli",
		attached:  meta.Payload.Timestamp,
		SessionID: "codex-" + id, PID: pid, Cwd: meta.Payload.Cwd, Transcript: path,
		Version: sanitizeShort(meta.Payload.Version), NoTerminal: source != "cli",
		shared: source == "vscode" || source == "appServer",
	}, true
}

type codexLimit struct {
	Used  float64 `json:"used_percent"`
	Reset int64   `json:"resets_at"`
}

type codexRecord struct {
	Timestamp time.Time
	Type      string
	Payload   struct {
		Type, Name, Role, Phase, Status string
		Model                           string // turn_context
		Input, Arguments                string
		CallID                          string `json:"call_id"`
		RateLimits                      *struct {
			Primary, Secondary *codexLimit
		} `json:"rate_limits"`
		Message string // of an error event
		Info    string `json:"codex_error_info"`
		Error   *struct {
			Message string
			Info    string `json:"codex_error_info"`
		} // why a finished turn has no answer
	}
}

const codexLimitReached = "usage_limit_exceeded"

var codexRetryAt = regexp.MustCompile(`try again at (?:([A-Z][a-z]{2} \d{1,2})(?:st|nd|rd|th),? (\d{4}),? )?(\d{1,2}:\d{2} [AP]M)`)

// codexReset reads the hour in "try again at 4:18 PM", which Codex writes in
// local time, with the date only when it is not the same day.
func codexReset(msg string, at time.Time) time.Time {
	m := codexRetryAt.FindStringSubmatch(msg)
	if m == nil {
		return time.Time{}
	}
	at = at.In(time.Local)
	if m[1] != "" {
		t, _ := time.ParseInLocation("Jan 2 2006 3:04 PM", m[1]+" "+m[2]+" "+m[3], time.Local)
		return t
	}
	h, err := time.Parse("3:04 PM", m[3])
	if err != nil {
		return time.Time{}
	}
	t := time.Date(at.Year(), at.Month(), at.Day(), h.Hour(), h.Minute(), 0, 0, time.Local)
	if t.Before(at.Truncate(time.Minute)) {
		t = t.AddDate(0, 0, 1)
	}
	return t
}

// CodexReset is codexReset for the engine of the swarms.
func CodexReset(msg string, at time.Time) time.Time { return codexReset(msg, at) }

// codexLimited sets the limit of a from the last known windows and the last
// refused turn, if no turn has passed since.
func codexLimited(a *Agent, windows [2]*codexLimit, refused time.Time, msg string, now time.Time) {
	names := [2]string{"primary", "secondary"}
	set := func(t time.Time, kind string) {
		t = t.UTC()
		a.Limited, a.LimitResets, a.LimitType = true, &t, kind
	}
	for i, v := range windows {
		if v != nil && v.Used >= 100 && v.Reset > now.Unix() {
			set(time.Unix(v.Reset, 0), names[i])
		}
	}
	if a.Limited || refused.IsZero() {
		return
	}
	reset := codexReset(msg, refused)
	if reset.IsZero() {
		// No hour announced: for an hour, like Claude Code.
		if now.Before(refused.Add(time.Hour)) {
			a.Limited = true
		}
		return
	}
	// The message stops at the minute; the window knows the second and the kind.
	kind := ""
	for i, v := range windows {
		if v != nil && time.Unix(v.Reset, 0).Truncate(time.Minute).Equal(reset) {
			reset, kind = time.Unix(v.Reset, 0), names[i]
			break
		}
	}
	if kind == "" {
		reset = reset.Add(time.Minute)
	}
	if now.Before(reset) {
		set(reset, kind)
	}
}

func codexAgent(o Options, s Session, now time.Time) Agent {
	project := filepath.Base(s.Cwd)
	a := Agent{SessionID: s.SessionID, Name: "Codex-" + s.SessionID[len(s.SessionID)-6:], Project: project, Cwd: s.Cwd, PID: s.PID, AppServerPID: s.appServerPID, Version: s.Version, Provider: "codex", AgentType: "codex", State: Idle}
	f, err := os.Open(s.Transcript)
	if err != nil {
		return a
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil {
		return a
	}
	a.Since = stat.ModTime().UTC()
	start := max(0, stat.Size()-o.TailBytes)
	sc := bufio.NewScanner(io.NewSectionReader(f, start, stat.Size()-start))
	sc.Buffer(nil, int(o.TailBytes)+1)
	if start > 0 {
		sc.Scan()
	}
	var active, refusal string
	var windows [2]*codexLimit
	var refused time.Time
	for sc.Scan() {
		var r codexRecord
		if json.Unmarshal(sc.Bytes(), &r) != nil || r.Timestamp.IsZero() {
			continue
		}
		p := r.Payload
		state := Thinking
		tool, wait, file := "", "", ""
		if r.Type == "event_msg" {
			if p.Info == codexLimitReached {
				refused, refusal = r.Timestamp, p.Message
			} else if p.Error != nil && p.Error.Info == codexLimitReached {
				refused, refusal = r.Timestamp, p.Error.Message
			}
		}
		switch r.Type {
		case "turn_context":
			if p.Model != "" {
				a.Brain = brainOf(p.Model)
			}
			continue
		case "event_msg":
			switch p.Type {
			case "task_started", "turn_started", "user_message":
			case "task_complete", "turn_complete", "turn_aborted":
				state = Idle
			case "error", "turn_failed":
				state = Error
			case "exec_approval_request", "apply_patch_approval_request":
				state, wait = Waiting, "permission"
			case "token_count":
				// A refused turn reports no window at all: that says nothing
				// new, and must not erase the limit just reached.
				if l := p.RateLimits; l != nil && (l.Primary != nil || l.Secondary != nil) {
					windows, refused = [2]*codexLimit{l.Primary, l.Secondary}, time.Time{}
				}
				continue
			default:
				continue
			}
		case "response_item":
			switch p.Type {
			case "message":
				if p.Role == "assistant" && p.Phase == "final_answer" {
					state = Idle
				} else if p.Role != "user" && p.Role != "assistant" {
					continue
				}
			case "function_call", "custom_tool_call", "local_shell_call", "web_search_call":
				active = p.CallID
				state = Working
				if slugName.MatchString(p.Name) {
					tool = p.Name
				}
				switch p.Name {
				case "exec_command", "write_stdin":
					tool = "Bash"
				case "apply_patch":
					tool = "Edit"
					// Only the path in a patch header belongs in the public view.
					if m := patchPath.FindStringSubmatch(p.Input); m != nil {
						file = m[1]
					}
				case "read_file", "view_image", "write_file":
					var arg struct{ Path string }
					if json.Unmarshal([]byte(p.Arguments), &arg) == nil {
						file = arg.Path
					}
				case "spawn_agent", "wait_agent", "wait", "send_input", "followup_task":
					state, tool = Delegating, "Agent"
				case "request_user_input", "request_user_input_async":
					state, wait = Waiting, "question"
				}
			case "function_call_output", "custom_tool_call_output":
				if active != "" && p.CallID != active {
					continue
				}
				if p.Status == "failed" {
					state = Error
				}
			case "reasoning":
			default:
				continue
			}
		default:
			continue
		}
		if a.State != state || a.Tool != tool || a.WaitingFor != wait || state == Idle || state == Error {
			a.Since = r.Timestamp
		}
		a.State, a.Tool, a.WaitingFor, a.File = state, tool, wait, file
		if state != Working && state != Delegating && state != Waiting {
			active = ""
		}
	}
	codexLimited(&a, windows, refused, refusal, now)
	if a.State == Error && now.Sub(a.Since) > o.ErrorFor {
		a.State = Idle
	}
	if a.State == Idle && now.Sub(a.Since) > o.SleepAfter {
		a.State = Sleeping
	}
	return a
}
