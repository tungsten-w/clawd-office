package claudestate

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// The sessions that are over: what the programs keep of them is enough to
// start them again, and to tell what they did. Like Conversation, this is
// text of the conversations, only for package talk.

// Past is a session that can be on or off: Live tells.
type Past struct {
	SessionID string    `json:"session_id"`
	Agent     string    `json:"agent"` // "claude", "codex", "opencode", "qwen4", "unsensored" or "agy", as in talk.Launch
	Title     string    `json:"title,omitempty"`
	Cwd       string    `json:"cwd"`
	Model     string    `json:"model,omitempty"`
	Brain     string    `json:"brain,omitempty"`
	Last      time.Time `json:"last"` // when it last wrote something
	// Own: the user worked with it in a terminal. The others are one-shot
	// runs, helpers and members of swarms.
	Own bool `json:"-"`
	// Held: a program still has it open, though the office does not see it:
	// it must not be started a second time.
	Held bool `json:"-"`
	// Seat: a swarm member on Codex, whose thread the office does not show.
	Seat bool `json:"-"`

	Moved bool `json:"-"` // it came from another machine: Cwd is not that of its first lines

	path string // its transcript, "" for OpenCode
}

// File is its transcript, "" for OpenCode.
func (p Past) File() string { return p.path }

var (
	claudeID = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
	rollout  = regexp.MustCompile(`^rollout-(20\d\d)-(\d\d)-(\d\d)T\d\d-\d\d-\d\d-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$`)
)

// PlaceOf is where the program of an agent looks for a conversation, for a
// session that works in dir. ok is false when the names are not those of one:
// they come from another machine.
func PlaceOf(opts Options, agent, id, name, dir string) (path string, ok bool) {
	opts.defaults()
	switch agent {
	case "claude":
		if claudeID.MatchString(id) && name == id+".jsonl" {
			return filepath.Join(opts.ClaudeDir, "projects", encodeCwd(dir), name), true
		}
	case "codex":
		if m := rollout.FindStringSubmatch(name); m != nil && id == "codex-"+m[4] && opts.CodexDir != "" && opts.CodexDir != "-" {
			return filepath.Join(opts.CodexDir, "sessions", m[1], m[2], m[3], name), true
		}
	}
	return "", false
}

// FilesOf lists the transcripts this machine has of a session.
func FilesOf(opts Options, id string) (out []string) {
	opts.defaults()
	if thread, ok := strings.CutPrefix(id, "codex-"); ok && claudeID.MatchString(thread) {
		return codexRollouts(opts, thread)
	}
	if claudeID.MatchString(id) {
		out, _ = filepath.Glob(filepath.Join(opts.ClaudeDir, "projects", "*", id+".jsonl"))
	}
	return out
}

// Work is what a session did, drawn from its whole transcript.
type Work struct {
	Started  time.Time  `json:"started,omitzero"`
	Ended    time.Time  `json:"ended,omitzero"`
	Asked    int        `json:"asked"`    // requests of the user
	Requests []WorkAsk  `json:"requests"` // the last ones, oldest first
	Files    []WorkFile `json:"files"`    // most changed first
	Changed  int        `json:"changed"`  // files changed, Files may list fewer
	Commands int        `json:"commands"` // run in a shell
	Tools    int        `json:"tools"`    // calls in all
	Answer   string     `json:"answer,omitempty"`
	Partial  bool       `json:"partial,omitempty"` // only the end was read
	Messages []Message  `json:"messages"`          // the end of the conversation
}

type WorkAsk struct {
	Text string    `json:"text"`
	Time time.Time `json:"time"`
}

type WorkFile struct {
	Path  string `json:"path"`
	Times int    `json:"times"`
}

const (
	workBytes    = 64 << 20 // of a transcript
	workAsks     = 40
	workFiles    = 60
	workMessages = 160
	pastHead     = 512 << 10
	pastTail     = 256 << 10
)

type pastKey struct {
	path string
	size int64
	at   time.Time
}

// What was read of each transcript, until it changes. A nil value: nothing
// there to come back to.
var pastRead sync.Map // path -> pastEntry

type pastEntry struct {
	key pastKey
	p   *Past
}

func pastFile(path string, st os.FileInfo, read func(string, os.FileInfo) *Past) *Past {
	key := pastKey{path, st.Size(), st.ModTime()}
	if v, ok := pastRead.Load(path); ok && v.(pastEntry).key == key {
		return v.(pastEntry).p
	}
	p := read(path, st)
	pastRead.Store(path, pastEntry{key, p})
	return p
}

type dated struct {
	path string
	st   os.FileInfo
}

func newest(paths []string, max int) []dated {
	var out []dated
	for _, p := range paths {
		if st, err := os.Stat(p); err == nil && st.Mode().IsRegular() {
			out = append(out, dated{p, st})
		}
	}
	slices.SortFunc(out, func(a, b dated) int { return b.st.ModTime().Compare(a.st.ModTime()) })
	return out[:min(len(out), max)]
}

// PastSessions lists the sessions of the user that are over, the last one
// first: those that keep accepts, at most max for each program.
func PastSessions(opts Options, max int, keep func(Past) bool) []Past {
	opts.defaults()
	live, held := liveIDs(opts), heldIDs(opts)
	var out []Past
	add := func(p *Past, n *int) {
		if p != nil && p.Own && *n < max && !live[p.SessionID] && keep(*p) {
			q := *p
			q.Held = held[p.SessionID]
			out = append(out, q)
			*n++
		}
	}
	n := 0
	files, _ := filepath.Glob(filepath.Join(opts.ClaudeDir, "projects", "*", "*.jsonl"))
	for _, f := range newest(files, 3000) {
		if n >= max {
			break
		}
		add(pastFile(f.path, f.st, pastClaude), &n)
	}
	n = 0
	if opts.CodexDir != "" && opts.CodexDir != "-" {
		names := codexTitles(opts.CodexDir)
		for _, f := range newest(codexRollouts(opts, "*"), 1500) {
			if n >= max {
				break
			}
			if p := pastFile(f.path, f.st, pastCodex); p != nil {
				add(p.named(names), &n)
			}
		}
	}
	n = 0
	for _, x := range openCodePast(opts) {
		add(x, &n)
	}
	n = 0
	for _, x := range agyPast(opts, "") {
		add(x, &n)
	}
	slices.SortFunc(out, func(a, b Past) int { return b.Last.Compare(a.Last) })
	return out
}

func liveIDs(opts Options) map[string]bool {
	out := map[string]bool{}
	for _, id := range SessionPIDs(opts) {
		out[id] = true
	}
	return out
}

// heldIDs are the conversations a program has open, seen from its side: the
// office does not list a Codex thread that is silent for long, nor an OpenCode
// session that works without a terminal of its own.
func heldIDs(opts Options) map[string]bool {
	out := map[string]bool{}
	if opts.CodexDir != "" && opts.CodexDir != "-" {
		for _, paths := range codexLockedPaths(opts, filepath.Join(opts.CodexDir, "sessions")) {
			for _, p := range paths {
				if m := rolloutName.FindStringSubmatch(filepath.Base(p)); m != nil {
					out["codex-"+m[1]] = true
				}
			}
		}
	}
	for _, s := range agySessions(opts) {
		out[s.SessionID] = true
	}
	var active struct {
		Data map[string]json.RawMessage `json:"data"`
	}
	if openCodeGet(opts, "/api/session/active", &active) == nil {
		for id := range active.Data {
			out[id] = true
		}
	}
	return out
}

// FindPast looks for one session by its id, whoever started it.
func FindPast(opts Options, id string) (Past, bool) {
	opts.defaults()
	var p *Past
	switch {
	case !pastID.MatchString(id):
	case strings.HasPrefix(id, "ses_"):
		var r struct {
			Data openCodePastInfo `json:"data"`
		}
		if openCodeGet(opts, "/api/session/"+url.PathEscape(id), &r) == nil && r.Data.ID == id {
			p = r.Data.past()
		}
	case strings.HasPrefix(id, agyPrefix):
		if l := agyPast(opts, strings.TrimPrefix(id, agyPrefix)); len(l) == 1 {
			p = l[0]
		}
	case strings.HasPrefix(id, "codex-"):
		if opts.CodexDir == "" || opts.CodexDir == "-" {
			break
		}
		for _, f := range newest(codexRollouts(opts, strings.TrimPrefix(id, "codex-")), 1) {
			if p = pastFile(f.path, f.st, pastCodex); p != nil {
				p = p.named(codexTitles(opts.CodexDir))
			}
		}
	default:
		files, _ := filepath.Glob(filepath.Join(opts.ClaudeDir, "projects", "*", id+".jsonl"))
		for _, f := range newest(files, 1) {
			p = pastFile(f.path, f.st, pastClaude)
		}
	}
	if p == nil {
		return Past{}, false
	}
	q := *p
	q.Held = heldIDs(opts)[id]
	return q, true
}

var pastID = regexp.MustCompile(`^[0-9A-Za-z_-]{8,64}$`)

func codexRollouts(opts Options, id string) []string {
	files, _ := filepath.Glob(filepath.Join(opts.CodexDir, "sessions", "*", "*", "*", "rollout-*"+id+".jsonl"))
	return files
}

func (p *Past) named(titles map[string]string) *Past {
	q := *p
	if t := clipTitle(titles[strings.TrimPrefix(p.SessionID, "codex-")]); t != "" {
		q.Title = t
	}
	return &q
}

// headLines gives the first whole lines of a file until do says to stop.
func headLines(path string, do func([]byte) bool) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	r := bufio.NewReaderSize(io.LimitReader(f, pastHead), 64<<10)
	for {
		line, err := r.ReadBytes('\n')
		if err != nil || !do(line) {
			return
		}
	}
}

func pastClaude(path string, st os.FileInfo) *Past {
	id := strings.TrimSuffix(filepath.Base(path), ".jsonl")
	if !pastID.MatchString(id) || strings.HasPrefix(id, "agent-") {
		return nil
	}
	p := &Past{SessionID: id, Agent: "claude", Last: st.ModTime(), path: path}
	ask, entry, command, used := "", "", "", false
	asked := func(ms []Message) {
		ask = firstNonEmpty(ask, askedIn(ms))
		for _, m := range ms {
			used = used || m.Role == "assistant" || m.Role == "tool"
			if m.Role == "user" {
				command = firstNonEmpty(command, m.Text)
			}
		}
	}
	headLines(path, func(line []byte) bool {
		var r struct{ Cwd, Entrypoint string }
		if json.Unmarshal(line, &r) == nil {
			p.Cwd, entry = firstNonEmpty(p.Cwd, r.Cwd), firstNonEmpty(entry, r.Entrypoint)
		}
		asked(parseMessages(line))
		return ask == "" || p.Cwd == "" || entry == ""
	})
	late := ask == "" // its first request may hold an image, too long to be read
	eachLine(path, pastTail, func(line []byte) {
		if late {
			asked(parseMessages(line))
		}
		var r struct {
			Cwd, Entrypoint            string
			Type, AITitle, CustomTitle string
			IsSidechain                bool
			Message                    struct{ Model string }
		}
		if p.Cwd == "" || entry == "" {
			// It may have changed folder since: only the one it is filed under.
			if json.Unmarshal(line, &r) == nil && encodeCwd(r.Cwd) == filepath.Base(filepath.Dir(path)) {
				p.Cwd = r.Cwd
			}
			entry = firstNonEmpty(entry, r.Entrypoint)
		}
		switch {
		case !bytes.Contains(line, []byte(`-title"`)) && !bytes.Contains(line, []byte(`"type":"assistant"`)), json.Unmarshal(line, &r) != nil:
		case r.Type == "ai-title" || r.Type == "custom-title":
			p.Title = firstNonEmpty(r.CustomTitle, r.AITitle, p.Title)
		case r.Type == "assistant" && !r.IsSidechain && !strings.HasPrefix(r.Message.Model, "<"):
			p.Model = firstNonEmpty(r.Message.Model, p.Model)
		}
	})
	if ask == "" && !used || !filepath.IsAbs(p.Cwd) {
		return nil // opened, never used: Claude Code would not resume it
	}
	p.Title = clipTitle(firstNonEmpty(p.Title, ask, command))
	p.Brain, p.Own = brainOf(p.Model), entry == "cli"
	return p
}

func pastCodex(path string, st os.FileInfo) *Past {
	m := rolloutName.FindStringSubmatch(filepath.Base(path))
	if m == nil {
		return nil
	}
	id := m[len(m)-1]
	p := &Past{SessionID: "codex-" + id, Agent: "codex", Last: st.ModTime(), path: path}
	var meta struct {
		Payload struct {
			Cwd, Originator string
			ThreadSource    string `json:"thread_source"`
		}
	}
	first, ask, used := true, "", false
	headLines(path, func(line []byte) bool {
		if first {
			first = false
			return json.Unmarshal(line, &meta) == nil && filepath.IsAbs(meta.Payload.Cwd)
		}
		if bytes.Contains(line, []byte(`"turn_context"`)) {
			var r codexRecord
			if json.Unmarshal(line, &r) == nil {
				p.Model = firstNonEmpty(p.Model, r.Payload.Model)
			}
		}
		ask = firstNonEmpty(ask, askedIn(codexMessages(line)))
		return ask == "" || p.Model == ""
	})
	if ask == "" { // as above
		eachLine(path, pastTail, func(line []byte) {
			ms := codexMessages(line)
			ask, used = firstNonEmpty(ask, askedIn(ms)), used || len(ms) > 0
		})
	}
	src := meta.Payload.ThreadSource
	if ask == "" && !used || src != "" && src != "user" && src != "essaim" {
		return nil // never used, or an inner thread of Codex
	}
	p.Cwd, p.Title, p.Seat = meta.Payload.Cwd, clipTitle(ask), src == "essaim"
	p.Own = !p.Seat && meta.Payload.Originator == "codex-tui"
	return p
}

type openCodePastInfo struct {
	ID       string `json:"id"`
	ParentID string `json:"parentID"`
	Agent    string `json:"agent"`
	Tokens   struct {
		Output int `json:"output"`
	} `json:"tokens"`
	openCodeInfo
}

func (i openCodePastInfo) past() *Past {
	p := &Past{SessionID: i.ID, Agent: "opencode", Cwd: i.Location.Directory, Model: i.Model.ID, Brain: brainOf(i.Model.ID), Last: msTime(max(i.Time.Updated, i.Time.Idle))}
	if !strings.HasPrefix(i.Title, "New session") {
		p.Title = clipTitle(i.Title)
	}
	if i.Model.ProviderID == "local" && strings.HasPrefix(i.Model.ID, "qwen4") {
		p.Agent = "qwen4" // its program wakes the model up
	}
	if i.Model.ProviderID == "local" && i.Model.ID == "gemma3-12b-abliterated" {
		p.Agent = "unsensored" // same
	}
	// The terminal writes the agent it uses; "opencode run" does not.
	p.Own = i.ParentID == "" && i.Agent != "" && i.Agent != "member" && i.Tokens.Output > 0
	return p
}

func openCodePast(opts Options) (out []*Past) {
	var r struct {
		Data []openCodePastInfo `json:"data"`
	}
	if openCodeGet(opts, "/api/session?limit=100&order=desc", &r) != nil {
		return nil
	}
	for _, i := range r.Data {
		if openCodeIDRe.MatchString(i.ID) && filepath.IsAbs(i.Location.Directory) {
			out = append(out, i.past())
		}
	}
	return out
}

// askedIn is the first thing a person asked in these messages: neither a
// command of the program nor a note of the office.
func askedIn(ms []Message) string {
	for _, m := range ms {
		if t := strings.TrimSpace(m.Text); m.Role == "user" && t != "" && !strings.HasPrefix(t, "/") && !strings.HasPrefix(t, "[clawd-office") && !strings.HasPrefix(t, "⏹") {
			return t
		}
	}
	return ""
}

// patchFile finds the files in the patches of Codex, however they are quoted.
var patchFile = regexp.MustCompile(`\*\*\* (?:Add|Update|Delete) File: ([^\\\n"'` + "`" + `]+)`)

// WorkOf reads what a session did.
func WorkOf(opts Options, p Past) Work {
	opts.defaults()
	w := Work{Requests: []WorkAsk{}, Files: []WorkFile{}, Messages: []Message{}}
	files := map[string]int{}
	if p.path == "" {
		var ms []Message
		ms, w.Partial = openCodeAll(opts, p.SessionID, 10)
		for _, m := range ms {
			w.add(m, nil, files)
		}
	} else {
		parse := parseMessages
		switch p.Agent {
		case "codex":
			parse = codexMessages
		case "agy":
			parse = agyMessages
		}
		if st, err := os.Stat(p.path); err == nil {
			w.Partial = st.Size() > workBytes
		}
		eachLine(p.path, workBytes, func(line []byte) {
			for _, m := range parse(line) {
				w.add(m, line, files)
			}
		})
	}
	for f, n := range files {
		if r, err := filepath.Rel(p.Cwd, f); err == nil && filepath.IsAbs(f) && !strings.HasPrefix(r, "..") {
			f = r
		}
		w.Files = append(w.Files, WorkFile{f, n})
	}
	slices.SortFunc(w.Files, func(a, b WorkFile) int {
		if a.Times != b.Times {
			return b.Times - a.Times
		}
		return strings.Compare(a.Path, b.Path)
	})
	w.Changed = len(w.Files)
	w.Files = w.Files[:min(len(w.Files), workFiles)]
	return w
}

func (w *Work) add(m Message, line []byte, files map[string]int) {
	if !m.Time.IsZero() {
		if w.Started.IsZero() {
			w.Started = m.Time
		}
		w.Ended = m.Time
	}
	switch m.Role {
	case "user":
		if t := askedIn([]Message{m}); t != "" {
			w.Asked++
			if w.Requests = append(w.Requests, WorkAsk{clip(t, 600), m.Time}); len(w.Requests) > workAsks {
				w.Requests = w.Requests[1:]
			}
		}
	case "assistant":
		w.Answer = m.Text
	case "tool":
		w.Tools++
		switch m.Tool {
		case "Bash", "shell", "exec_command", "local_shell":
			w.Commands++
		case "Edit", "Write", "MultiEdit", "NotebookEdit":
			for _, k := range []string{"file_path", "filePath", "notebook_path", "path"} {
				if f, _ := m.Input[k].(string); f != "" {
					files[f]++
					break
				}
			}
		}
		if m.Tool == "exec" && (bytes.Contains(line, []byte("exec_command(")) || bytes.Contains(line, []byte("eval(load("))) {
			w.Commands++ // a script of Codex, that runs commands
		}
		if bytes.Contains(line, []byte("*** ")) {
			for _, f := range patchFile.FindAllSubmatch(line, -1) {
				files[strings.TrimSpace(string(f[1]))]++
			}
		}
	}
	if w.Messages = append(w.Messages, m); len(w.Messages) > workMessages {
		w.Messages = w.Messages[1:]
	}
}
