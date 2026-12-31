// Package claudestate derives the live state of local Claude Code sessions
// from the files Claude Code writes under ~/.claude. It is strictly
// read-only: it opens files for reading, never writes, never executes
// anything, and only extracts the tool name, the touched file path and the
// session status. Prompt text, command lines and tool output are never
// copied into the returned values.
package claudestate

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/sprites"
)

// State is the coarse activity of an agent, used to pick its animation.
type State string

const (
	Working    State = "working"    // a tool is running
	Thinking   State = "thinking"   // busy, no tool in flight
	Delegating State = "delegating" // waiting on subagents
	Waiting    State = "waiting"    // needs user input
	Idle       State = "idle"       // turn finished recently
	Sleeping   State = "sleeping"   // idle for a long time
	Error      State = "error"      // last thing that happened was an error
)

// Agent is the public, privacy-filtered view of one Claude Code session.
type Agent struct {
	AppServerPID int       `json:"app_server_pid,omitempty"`
	Provider     string    `json:"provider,omitempty"`
	Brain        string    `json:"brain,omitempty"` // the model behind it when it is a guest with its own character: "deepseek", "kimi-k3"...
	SessionID    string    `json:"session_id"`
	Name         string    `json:"name"`
	Cwd          string    `json:"cwd"`
	Project      string    `json:"project"`
	PID          int       `json:"pid"`
	State        State     `json:"state"`
	Tool         string    `json:"tool,omitempty"`
	File         string    `json:"file,omitempty"`
	WaitingFor   string    `json:"waiting_for,omitempty"`
	Since        time.Time `json:"since"`
	Version      string    `json:"version,omitempty"`
	Kind         string    `json:"kind,omitempty"`       // interactive, bg, ...
	AgentType    string    `json:"agent_type,omitempty"` // `claude --agent <name>`, slug only
	// Usage limit reached (only the fact, the reset time and the limit kind).
	Limited     bool       `json:"limited,omitempty"`
	LimitResets *time.Time `json:"limit_resets,omitempty"`
	LimitType   string     `json:"limit_type,omitempty"`
	// The tree of the sessions.
	Parent   string `json:"parent,omitempty"` // session of the same machine that started this one
	Subs     []Sub  `json:"subs,omitempty"`
	SubsDone int    `json:"subs_done,omitempty"` // finished in all, more than Subs may list
}

// Look names the character that plays the agent: "deepseek", a model of
// OpenCode Go ("kimi-k3"), "codex", "opencode", "gemini" or "" (Clawd). The model wins over the program that runs it.
func (a Agent) Look() string {
	if a.Brain != "" {
		return a.Brain
	}
	switch a.Provider {
	case "codex", "opencode":
		return a.Provider
	case "antigravity":
		return "gemini"
	}
	return ""
}

// BrainOf is brainOf for the members of the swarms.
func BrainOf(model string) string { return brainOf(model) }

// brainOf recognizes a guest model. Only a word of our own list is
// published, never a model name we do not know.
func brainOf(model string) string {
	if strings.Contains(strings.ToLower(model), "deepseek") {
		return "deepseek"
	}
	if strings.Contains(strings.ToLower(model), "gemini") {
		return "gemini"
	}
	return sprites.GoChibi(model)
}

// Snapshot is the state of every live session on one host.
type Snapshot struct {
	Host   string    `json:"host"`
	Time   time.Time `json:"time"`
	Agents []Agent   `json:"agents"`
	CPU    *int      `json:"cpu,omitempty"` // host CPU use in %, steps of 5
}

// Options tunes Scan. Zero values pick sensible defaults.
type Options struct {
	CodexDir    string        // default $CODEX_HOME or ~/.codex, "-" disables
	ClaudeDir   string        // default ~/.claude
	OpenCodeDir string        // OpenCode state dir with service.json (default ~/.local/state/opencode, "-" disables)
	AgyDir      string        // Antigravity CLI state (default ~/.gemini/antigravity-cli, "-" disables)
	SeatsDir    string        // transcripts of the swarm members on Codex and OpenCode, "" without
	ProcDir     string        // default /proc
	SleepAfter  time.Duration // idle longer than this => sleeping (default 15m)
	ErrorFor    time.Duration // how long an error stays visible (default 30s)
	TailBytes   int64         // how much of each transcript to read (default 512KiB)
}

func (o *Options) defaults() {
	if o.AgyDir == "" && o.ClaudeDir == "" {
		home, _ := os.UserHomeDir()
		o.AgyDir = filepath.Join(home, ".gemini", "antigravity-cli")
	}
	if o.CodexDir == "" && o.ClaudeDir == "" {
		o.CodexDir = os.Getenv("CODEX_HOME")
		if o.CodexDir == "" {
			home, _ := os.UserHomeDir()
			o.CodexDir = filepath.Join(home, ".codex")
		}
	}
	if o.ClaudeDir == "" {
		home, _ := os.UserHomeDir()
		o.ClaudeDir = filepath.Join(home, ".claude")
	}
	if o.OpenCodeDir == "" {
		home, _ := os.UserHomeDir()
		o.OpenCodeDir = filepath.Join(home, ".local", "state", "opencode")
	}
	if o.ProcDir == "" {
		o.ProcDir = "/proc"
	}
	if o.SleepAfter == 0 {
		o.SleepAfter = 15 * time.Minute
	}
	if o.ErrorFor == 0 {
		o.ErrorFor = 30 * time.Second
	}
	if o.TailBytes == 0 {
		o.TailBytes = 512 << 10
	}
}

// ClaudeHome is the Claude Code directory in use.
func (o Options) ClaudeHome() string {
	o.defaults()
	return o.ClaudeDir
}

// AgyHome is the Antigravity CLI directory in use.
func (o Options) AgyHome() string {
	o.defaults()
	return o.AgyDir
}

// CodexHome is the Codex directory in use, "" when Codex is disabled.
func (o Options) CodexHome() string {
	o.defaults()
	if o.CodexDir == "-" {
		return ""
	}
	return o.CodexDir
}

// sessionFile mirrors the fields we use from ~/.claude/sessions/<pid>.json.
type sessionFile struct {
	PID             int    `json:"pid"`
	SessionID       string `json:"sessionId"`
	Cwd             string `json:"cwd"`
	ProcStart       string `json:"procStart"`
	Version         string `json:"version"`
	Name            string `json:"name"`
	NameSource      string `json:"nameSource"`
	Kind            string `json:"kind"`
	Agent           string `json:"agent"`
	Status          string `json:"status"`
	WaitingFor      string `json:"waitingFor"`
	StatusUpdatedAt int64  `json:"statusUpdatedAt"`
	UpdatedAt       int64  `json:"updatedAt"`
}

var (
	sessionName = regexp.MustCompile(`^[0-9]+\.json$`)
	slugName    = regexp.MustCompile(`^[A-Za-z0-9._-]{1,32}$`)
)

// safeName returns a display name that cannot carry prompt text. Claude Code
// may name a session after an AI-generated title of the conversation (seen
// on background sessions); only auto-derived names and short slugs are kept,
// anything else becomes "<project>-<session id prefix>".
func safeName(sf sessionFile) string {
	if sf.Name != "" && (sf.NameSource == "derived" || sf.NameSource == "") && slugName.MatchString(sf.Name) {
		return sf.Name
	}
	id := sf.SessionID
	if len(id) > 4 {
		id = id[:4]
	}
	return filepath.Base(sf.Cwd) + "-" + id
}

// Scan reads the session registry and transcripts and returns one Agent per
// live session, sorted by project then name.
func Scan(opts Options, now time.Time) (Snapshot, error) {
	opts.defaults()
	host, _ := os.Hostname()
	snap := Snapshot{Host: host, Time: now.UTC(), Agents: []Agent{}, CPU: cpu.usage(opts.ProcDir)}

	entries, err := os.ReadDir(filepath.Join(opts.ClaudeDir, "sessions"))
	if err != nil && !os.IsNotExist(err) {
		return snap, err
	}
	for _, e := range entries {
		// Only <pid>.json; the neighbouring .key files are never opened.
		if e.IsDir() || !sessionName.MatchString(e.Name()) {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(opts.ClaudeDir, "sessions", e.Name()))
		if err != nil {
			continue
		}
		var sf sessionFile
		if json.Unmarshal(raw, &sf) != nil || sf.PID == 0 || sf.SessionID == "" {
			continue
		}
		if !alive(opts.ProcDir, sf.PID, sf.ProcStart) {
			continue // stale file left behind by a session that exited
		}
		snap.Agents = append(snap.Agents, buildAgent(opts, sf, now))
	}
	for _, sess := range codexSessions(opts, now) {
		snap.Agents = append(snap.Agents, codexAgent(opts, sess, now))
	}
	for _, sess := range opencodeSessions(opts, now) {
		snap.Agents = append(snap.Agents, opencodeAgent(opts, sess, now))
	}
	for _, sess := range agySessions(opts) {
		snap.Agents = append(snap.Agents, agyAgent(opts, sess, now))
	}
	linkParents(opts, snap.Agents)
	sort.Slice(snap.Agents, func(i, j int) bool {
		a, b := snap.Agents[i], snap.Agents[j]
		if a.Project != b.Project {
			return a.Project < b.Project
		}
		return a.Name < b.Name
	})
	return snap, nil
}

// alive reports whether pid is running and, when procStart is known, that
// it is the same process (guards against PID reuse).
func alive(procDir string, pid int, procStart string) bool {
	stat, err := os.ReadFile(filepath.Join(procDir, strconv.Itoa(pid), "stat"))
	if err != nil {
		return false
	}
	if procStart == "" {
		return true
	}
	// Field 2 (comm) may contain spaces; parse after the last ')'.
	s := string(stat)
	i := strings.LastIndexByte(s, ')')
	if i < 0 {
		return false
	}
	fields := strings.Fields(s[i+1:])
	// After ')' fields start at field 3 (state); starttime is field 22.
	if len(fields) < 20 {
		return false
	}
	return fields[19] == procStart
}

func buildAgent(opts Options, sf sessionFile, now time.Time) Agent {
	a := Agent{
		SessionID: sf.SessionID,
		Name:      sf.Name,
		Cwd:       sf.Cwd,
		Project:   filepath.Base(sf.Cwd),
		PID:       sf.PID,
		Version:   sf.Version,
		Since:     msTime(sf.StatusUpdatedAt),
	}
	a.Name = safeName(sf)
	a.Kind = sanitizeShort(sf.Kind)
	if slugName.MatchString(sf.Agent) {
		a.AgentType = sf.Agent
	}
	tr := readTranscript(opts, sf)
	a.Brain = brainOf(tr.model)
	a.Subs, a.SubsDone = subagents(transcriptPath(opts, sf), now)

	switch sf.Status {
	case "waiting":
		a.State = Waiting
		a.WaitingFor = sanitizeShort(sf.WaitingFor)
		if tr.pending != nil {
			a.Tool, a.File = tr.pending.name, tr.pending.file
		}
	case "busy":
		switch {
		case tr.pending == nil:
			a.State = Thinking
		case isDelegation(tr.pending.name):
			a.State = Delegating
			a.Tool = tr.pending.name
		default:
			a.State = Working
			a.Tool, a.File = tr.pending.name, tr.pending.file
		}
	default: // "idle" or unknown
		a.State = Idle
		if !a.Since.IsZero() && now.Sub(a.Since) > opts.SleepAfter {
			a.State = Sleeping
		}
		if tr.lastError && !tr.lastAt.IsZero() && now.Sub(tr.lastAt) < opts.ErrorFor {
			a.State = Error
		}
	}
	if a.State == Thinking && tr.lastError && now.Sub(tr.lastAt) < opts.ErrorFor {
		a.State = Error
	}
	if !tr.limitAt.IsZero() {
		// Limited until the announced reset; without one, for an hour.
		until := tr.limitAt.Add(time.Hour)
		if !tr.limitResets.IsZero() {
			until = tr.limitResets
		}
		if now.Before(until) && !otherAccount(accountSwitches(opts.ClaudeDir), tr.limitAt) {
			a.Limited = true
			if !tr.limitResets.IsZero() {
				r := tr.limitResets
				a.LimitResets = &r
			}
			a.LimitType = sanitizeShort(tr.limitType)
		}
	}
	return a
}

func isDelegation(tool string) bool { return tool == "Agent" || tool == "Task" }

func msTime(ms int64) time.Time {
	if ms <= 0 {
		return time.Time{}
	}
	return time.UnixMilli(ms).UTC()
}

// sanitizeShort keeps short status labels and drops anything long enough to
// possibly carry user content.
func sanitizeShort(s string) string {
	if len(s) > 40 {
		return ""
	}
	return s
}
