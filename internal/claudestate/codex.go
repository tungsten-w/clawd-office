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
				out[i].NoTerminal = true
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
	var active string
	for sc.Scan() {
		var r codexRecord
		if json.Unmarshal(sc.Bytes(), &r) != nil || r.Timestamp.IsZero() {
			continue
		}
		p := r.Payload
		state := Thinking
		tool, wait, file := "", "", ""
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
				if l := p.RateLimits; l != nil {
					a.Limited, a.LimitResets, a.LimitType = false, nil, ""
					for i, v := range []*codexLimit{l.Primary, l.Secondary} {
						if v != nil && v.Used >= 100 && v.Reset > now.Unix() {
							t := time.Unix(v.Reset, 0).UTC()
							a.Limited, a.LimitResets, a.LimitType = true, &t, []string{"primary", "secondary"}[i]
						}
					}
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
	if a.State == Error && now.Sub(a.Since) > o.ErrorFor {
		a.State = Idle
	}
	if a.State == Idle && now.Sub(a.Since) > o.SleepAfter {
		a.State = Sleeping
	}
	return a
}
