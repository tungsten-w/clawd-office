package claudestate

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Titles returns what each live session is about, by session id, in the words
// of the program that runs it. A title is drawn from the conversation: like
// Conversation, it is token-protected and never part of a Snapshot.
func Titles(opts Options) map[string]string {
	opts.defaults()
	out := map[string]string{}
	add := func(id, title string) {
		if title = clipTitle(title); title != "" {
			out[id] = title
		}
	}
	entries, _ := os.ReadDir(filepath.Join(opts.ClaudeDir, "sessions"))
	for _, e := range entries {
		if e.IsDir() || !sessionName.MatchString(e.Name()) {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(opts.ClaudeDir, "sessions", e.Name()))
		var sf sessionFile
		if err != nil || json.Unmarshal(raw, &sf) != nil || sf.PID == 0 || sf.SessionID == "" || !alive(opts.ProcDir, sf.PID, sf.ProcStart) {
			continue
		}
		// The name is the title, given by Claude Code or by /rename, unless
		// it is only made from the folder.
		if sf.NameSource != "" && sf.NameSource != "derived" {
			add(sf.SessionID, sf.Name)
		}
		if out[sf.SessionID] == "" {
			add(sf.SessionID, transcriptTitle(transcriptPath(opts, sf), opts.TailBytes))
		}
		for _, e := range subEntries(transcriptPath(opts, sf)) {
			add(e.id, e.c.meta.Description)
		}
	}
	if codex := codexSessions(opts, time.Now()); len(codex) > 0 {
		names := codexTitles(opts.CodexDir)
		for _, s := range codex {
			add(s.SessionID, names[strings.TrimPrefix(s.SessionID, "codex-")])
		}
	}
	for _, s := range opencodeSessions(opts, time.Now()) {
		// "New session - <date>" until OpenCode finds a title.
		if t := openCodeMeta(opts, s.SessionID).Title; !strings.HasPrefix(t, "New session") {
			add(s.SessionID, t)
		}
	}
	for _, s := range agySessions(opts) {
		add(s.SessionID, agyAsk(s.Transcript))
	}
	return out
}

func clipTitle(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > 80 {
		s = strings.TrimSpace(string(r[:79])) + "…"
	}
	return s
}

// transcriptTitle is the last title written at the end of a transcript.
func transcriptTitle(path string, tailBytes int64) (title string) {
	eachLine(path, tailBytes, func(line []byte) {
		if !bytes.Contains(line, []byte(`"type":"ai-title"`)) {
			return
		}
		var rec struct{ Type, AITitle string }
		if json.Unmarshal(line, &rec) == nil && rec.Type == "ai-title" && rec.AITitle != "" {
			title = rec.AITitle
		}
	})
	return title
}

// codexTitles reads the names Codex gives its threads; the last one wins.
func codexTitles(dir string) map[string]string {
	out := map[string]string{}
	eachLine(filepath.Join(dir, "session_index.jsonl"), 1<<20, func(line []byte) {
		var rec struct {
			ID   string `json:"id"`
			Name string `json:"thread_name"`
		}
		if json.Unmarshal(line, &rec) == nil && rec.ID != "" {
			out[rec.ID] = rec.Name
		}
	})
	return out
}

// eachLine reads the whole lines in the last tailBytes of a file.
func eachLine(path string, tailBytes int64, do func([]byte)) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	size, _ := f.Seek(0, 2)
	start := max(0, size-tailBytes)
	f.Seek(start, 0)
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64<<10), 32<<20)
	if start > 0 {
		sc.Scan() // partial first line
	}
	for sc.Scan() {
		do(sc.Bytes())
	}
}
