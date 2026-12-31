package claudestate

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"time"
)

type pendingTool struct {
	id   string
	name string
	file string
}

type transcriptInfo struct {
	pending   *pendingTool // last tool_use without a tool_result yet
	lastError bool         // last tool_result / API reply was an error
	lastAt    time.Time    // timestamp of the record that set lastError
	// Usage limit: set by an API error record with error "rate_limit",
	// cleared by any later successful assistant reply.
	limitAt     time.Time
	limitResets time.Time
	limitType   string
	model       string // model of the last real assistant reply
}

// Only the fields needed are decoded; text, thinking, commands and tool
// output are never unmarshalled into anything we keep.
type record struct {
	Type              string    `json:"type"`
	Timestamp         time.Time `json:"timestamp"`
	IsSidechain       bool      `json:"isSidechain"`
	IsAPIErrorMessage bool      `json:"isApiErrorMessage"`
	Error             string    `json:"error"`
	QuotaLimits       *struct {
		ResetsAt      int64  `json:"resetsAt"`
		RateLimitType string `json:"rateLimitType"`
	} `json:"quotaLimits"`
	Message *struct {
		Model   string          `json:"model"`
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

type block struct {
	Type      string `json:"type"`
	ID        string `json:"id"`
	Name      string `json:"name"`
	ToolUseID string `json:"tool_use_id"`
	IsError   bool   `json:"is_error"`
	Input     struct {
		FilePath     string `json:"file_path"`
		NotebookPath string `json:"notebook_path"`
		Path         string `json:"path"`
	} `json:"input"`
}

func transcriptPath(opts Options, sf sessionFile) string {
	name := sf.SessionID + ".jsonl"
	direct := filepath.Join(opts.ClaudeDir, "projects", encodeCwd(sf.Cwd), name)
	if _, err := os.Stat(direct); err == nil {
		return direct
	}
	matches, _ := filepath.Glob(filepath.Join(opts.ClaudeDir, "projects", "*", name))
	if len(matches) > 0 {
		return matches[0]
	}
	return ""
}

// encodeCwd reproduces Claude Code's project directory naming: every
// character that is not a letter or digit becomes '-'.
func encodeCwd(cwd string) string {
	b := []byte(cwd)
	for i, c := range b {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9') {
			b[i] = '-'
		}
	}
	return string(b)
}

func readTranscript(opts Options, sf sessionFile) transcriptInfo {
	p := transcriptPath(opts, sf)
	if p == "" {
		return transcriptInfo{}
	}
	f, err := os.Open(p)
	if err != nil {
		return transcriptInfo{}
	}
	defer f.Close()
	return parseTail(f, opts.TailBytes, false)
}

// parseTail reads the last tailBytes of a transcript and replays it. side:
// it is the transcript of a subagent.
func parseTail(f io.ReadSeeker, tailBytes int64, side bool) transcriptInfo {
	size, err := f.Seek(0, io.SeekEnd)
	if err != nil {
		return transcriptInfo{}
	}
	start := size - tailBytes
	if start < 0 {
		start = 0
	}
	if _, err := f.Seek(start, io.SeekStart); err != nil {
		return transcriptInfo{}
	}
	r := bufio.NewReaderSize(f, 64<<10)
	if start > 0 {
		// Drop the partial first line.
		if _, err := r.ReadSlice('\n'); err != nil && err != bufio.ErrBufferFull {
			return transcriptInfo{}
		}
		for err == bufio.ErrBufferFull {
			_, err = r.ReadSlice('\n')
		}
	}
	return replay(r, side)
}

func replay(r io.Reader, side bool) transcriptInfo {
	var info transcriptInfo
	open := map[string]pendingTool{}
	var order []string

	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 1<<20), 16<<20)
	for sc.Scan() {
		line := sc.Bytes()
		// Cheap pre-filter: skip record types we never look at.
		if !bytes.Contains(line, []byte(`"type":"assistant"`)) && !bytes.Contains(line, []byte(`"type":"user"`)) {
			continue
		}
		var rec record
		if json.Unmarshal(line, &rec) != nil || rec.IsSidechain != side || rec.Message == nil {
			continue
		}
		if rec.Type != "assistant" && rec.Type != "user" {
			continue
		}
		if rec.Type == "assistant" {
			// Claude Code signs its own notices "<synthetic>".
			if m := rec.Message.Model; m != "" && m != "<synthetic>" {
				info.model = m
			}
			if rec.IsAPIErrorMessage && rec.Error == "rate_limit" {
				info.limitAt, info.limitResets, info.limitType = rec.Timestamp, time.Time{}, ""
				if q := rec.QuotaLimits; q != nil {
					if q.ResetsAt > 0 {
						info.limitResets = time.Unix(q.ResetsAt, 0).UTC()
					}
					info.limitType = q.RateLimitType
				}
			} else if !rec.IsAPIErrorMessage {
				info.limitAt, info.limitResets, info.limitType = time.Time{}, time.Time{}, ""
			}
		}
		var blocks []block
		if json.Unmarshal(rec.Message.Content, &blocks) != nil {
			// String content: a plain user prompt; a new turn clears errors.
			if rec.Type == "user" {
				info.lastError = false
				open, order = map[string]pendingTool{}, nil
			}
			continue
		}
		for _, b := range blocks {
			switch b.Type {
			case "tool_use":
				pt := pendingTool{id: b.ID, name: b.Name, file: firstNonEmpty(b.Input.FilePath, b.Input.NotebookPath, b.Input.Path)}
				open[b.ID] = pt
				order = append(order, b.ID)
				info.lastError = false
			case "tool_result":
				delete(open, b.ToolUseID)
				info.lastError = b.IsError
				info.lastAt = rec.Timestamp
			case "text":
				if rec.Type == "assistant" {
					info.lastError = rec.IsAPIErrorMessage
					info.lastAt = rec.Timestamp
				} else {
					// A new user prompt: anything still open was abandoned.
					info.lastError = false
					open, order = map[string]pendingTool{}, nil
				}
			}
		}
	}
	for i := len(order) - 1; i >= 0; i-- {
		if pt, ok := open[order[i]]; ok {
			info.pending = &pt
			break
		}
	}
	return info
}

func firstNonEmpty(s ...string) string {
	for _, v := range s {
		if v != "" {
			return v
		}
	}
	return ""
}
