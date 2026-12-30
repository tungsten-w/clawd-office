package claudestate

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sync"
	"time"
)

// VoiceShown stands for a recording in a conversation.
const VoiceShown = "🎤 Voice message"

// VoiceAsk, followed by a path, gives a recording to a Codex that runs in its
// own process: its terminal takes no sound, but a tool can return some (see
// cmd/clawd-office/listen.go).
const VoiceAsk = "Voice message from the user. Listen to it with the ecouter tool of clawd-office, then act on it as if it were written here. If you do not have this tool, say that this session must be closed and resumed once. File: "

var voiceAsked = regexp.MustCompile(`(?m)^` + regexp.QuoteMeta(VoiceAsk) + `/.*$`)

// CodexHears tells whether the model of a Codex session takes sound: "no" only
// when Codex itself lists the model without it, "yes" otherwise.
func CodexHears(o Options, transcript string) string {
	known := codexModels(o.CodexDir)
	if m, ok := known[lastCodexModel(transcript)]; ok && !slices.Contains(m, "audio") {
		return "no"
	}
	return "yes"
}

func lastCodexModel(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	size, _ := f.Seek(0, io.SeekEnd)
	b, _ := io.ReadAll(io.NewSectionReader(f, max(0, size-1<<20), 1<<20))
	for end := len(b); end > 0; {
		i := bytes.LastIndex(b[:end], []byte(`"type":"turn_context"`))
		if i < 0 {
			return ""
		}
		from, to := bytes.LastIndexByte(b[:i], '\n')+1, len(b)
		if n := bytes.IndexByte(b[i:], '\n'); n >= 0 {
			to = i + n
		}
		var r codexRecord
		if json.Unmarshal(b[from:to], &r) == nil && r.Type == "turn_context" && r.Payload.Model != "" {
			return r.Payload.Model
		}
		end = i
	}
	return ""
}

var models struct {
	sync.Mutex
	path string
	at   time.Time
	in   map[string][]string // model -> what it takes
}

// codexModels reads the list Codex keeps of its models, when it changed.
func codexModels(dir string) map[string][]string {
	path := filepath.Join(dir, "models_cache.json")
	st, err := os.Stat(path)
	if err != nil {
		return nil
	}
	models.Lock()
	defer models.Unlock()
	if models.path == path && models.at.Equal(st.ModTime()) {
		return models.in
	}
	var list struct {
		Models []struct {
			Slug  string
			Input []string `json:"input_modalities"`
		}
	}
	b, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(b, &list) != nil {
		return nil
	}
	in := map[string][]string{}
	for _, m := range list.Models {
		if m.Input != nil {
			in[m.Slug] = m.Input
		}
	}
	models.path, models.at, models.in = path, st.ModTime(), in
	return in
}
