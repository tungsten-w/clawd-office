package talk

import (
	"os"
	"path/filepath"
	"strings"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

// An attachment travels as its path, alone on one of the last lines of the
// message. A recording left there would only be a file name: Codex can be
// given the sound itself.

func (s *Service) uploads() string { return filepath.Join(filepath.Dir(s.TokenPath), "uploads") }

// The recordings Codex takes.
var audioType = map[string]string{".webm": "audio/webm", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav"}

// AudioType is the type of a recording, "" for any other file.
func AudioType(path string) string { return audioType[strings.ToLower(filepath.Ext(path))] }

func isAudio(p string) bool { return AudioType(p) != "" }

// splitFiles takes the uploaded files of a kind off the end of a message. Only
// the uploads folder counts: any other path is text the user wrote.
func (s *Service) splitFiles(text string, kind func(string) bool) (rest string, files []string) {
	lines := strings.Split(strings.TrimRight(text, "\r\n "), "\n")
	n := len(lines)
	for ; n > 0; n-- {
		p := strings.TrimSpace(lines[n-1])
		if filepath.Dir(p) != s.uploads() || !kind(p) {
			break
		}
		if st, err := os.Lstat(p); err != nil || !st.Mode().IsRegular() {
			break
		}
	}
	for _, l := range lines[n:] {
		files = append(files, strings.TrimSpace(l))
	}
	if files == nil {
		return text, nil
	}
	return strings.Join(lines[:n], "\n"), files
}

// askToListen replaces the recordings at the end of a message by a request to
// hear them with a tool, for a Codex that can only be reached by its terminal.
func (s *Service) askToListen(text string) string {
	rest, sounds := s.splitFiles(text, isAudio)
	if sounds == nil {
		return text
	}
	lines := []string{}
	if rest = strings.TrimSpace(rest); rest != "" {
		lines = append(lines, rest)
	}
	for _, p := range sounds {
		lines = append(lines, claudestate.VoiceAsk+p)
	}
	return strings.Join(lines, "\n")
}

func isCodex(sess claudestate.Session) bool { return strings.HasPrefix(sess.SessionID, "codex-") }
