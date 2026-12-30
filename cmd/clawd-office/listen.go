package main

import (
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

// ecouter gives Codex the sound of a voice message: a tool result may hold
// audio, which its terminal has no way to take. It is answered here, on the
// machine of the agent, where the page has put the file. Only Codex sees it:
// the other agents cannot hear.
var listenTool = schema{"name": "ecouter", "description": "Returns the sound of a voice message the user sent you from the office. Use it when a message gives you its file, and act on what is said as on a written request.",
	"annotations": schema{"readOnlyHint": true},
	"inputSchema": obj("fichier", schema{"fichier": str("the path given in the message")})}

const maxListen = 20 << 20

// listen reads a recording. Only the uploads folder can be read: this process
// is outside the sandbox of the agent.
func listen(path string) (map[string]any, error) {
	dir := filepath.Join(filepath.Dir(talk.DefaultTokenPath()), "uploads")
	mime := talk.AudioType(path)
	if filepath.Dir(path) != dir || mime == "" {
		return nil, errors.New("not a voice message of the office")
	}
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() {
		return nil, errors.New("this voice message is no longer there (they are kept 7 days)")
	}
	if st.Size() > maxListen {
		return nil, errors.New("this voice message is too long")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return map[string]any{"type": "audio", "data": base64.StdEncoding.EncodeToString(b), "mimeType": mime}, nil
}

func isCodex(client string) bool { return strings.Contains(strings.ToLower(client), "codex") }
