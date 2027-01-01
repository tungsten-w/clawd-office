package talk

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

// An attachment travels as its path, alone on one of the last lines of the
// message. Left there, the agent only reads a file name, and has to think of
// opening it. For images it can be given the picture itself.

// imageWait bounds the wait for Claude Code to take the images of a message.
// The web server gives up on the whole request after 8 s.
const imageWait = 4 * time.Second

var (
	imageExt = map[string]bool{".png": true, ".jpg": true, ".jpeg": true, ".gif": true, ".webp": true}
	imageTag = regexp.MustCompile(`\[Image #\d+\]`)
)

func (s *Service) uploads() string { return filepath.Join(filepath.Dir(s.TokenPath), "uploads") }

// The recordings Codex takes.
var audioType = map[string]string{".webm": "audio/webm", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav"}

// AudioType is the type of a recording, "" for any other file.
func AudioType(path string) string { return audioType[strings.ToLower(filepath.Ext(path))] }

func isImage(p string) bool { return imageExt[strings.ToLower(filepath.Ext(p))] }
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

// takesImages: Claude Code turns a pasted image path into the image, if the
// paste holds nothing else. The other agents get the path as text.
func takesImages(sess claudestate.Session) bool {
	return sess.IsClaude()
}

// pasteImages pastes each image on its own, and waits for its "[Image #n]" to
// show: Enter would otherwise leave before the picture. An image that is not
// taken in time stays in the prompt as a path.
func (s *Service) pasteImages(ctx context.Context, socket, pane string, images []string) error {
	tags := func() string {
		out, _ := s.tmux(ctx, socket, "", "capture-pane", "-p", "-J", "-t", pane)
		return strings.Join(imageTag.FindAllString(string(out), -1), "")
	}
	end := time.Now().Add(imageWait)
	for _, p := range images {
		before := tags()
		if err := s.paste(ctx, socket, pane, p); err != nil {
			return err
		}
		for tags() == before && time.Now().Before(end) {
			time.Sleep(60 * time.Millisecond)
		}
	}
	return nil
}

func isCodex(sess claudestate.Session) bool { return strings.HasPrefix(sess.SessionID, "codex-") }
