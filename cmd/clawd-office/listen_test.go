package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

func TestListen(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	dir := filepath.Join(filepath.Dir(talk.DefaultTokenPath()), "uploads")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	put := func(p string) string {
		if err := os.WriteFile(p, []byte("sound"), 0o600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	good, text, out := put(filepath.Join(dir, "a-voice.webm")), put(filepath.Join(dir, "b.txt")), put(filepath.Join(filepath.Dir(dir), "c.webm"))
	link := filepath.Join(dir, "d.webm")
	os.Symlink(out, link)
	run := func(client, path string) string {
		var b bytes.Buffer
		in := `{"id":1,"method":"initialize","params":{"clientInfo":{"name":"` + client + `"}}}
{"id":2,"method":"tools/list"}
{"id":3,"method":"tools/call","params":{"name":"ecouter","arguments":{"fichier":"` + path + `"}}}
`
		if err := runMCP(context.Background(), strings.NewReader(in), &b); err != nil {
			t.Fatal(err)
		}
		return b.String()
	}
	if s := run("codex-mcp-client", good); !strings.Contains(s, `"name":"ecouter"`) || !strings.Contains(s, `{"data":"c291bmQ=","mimeType":"audio/webm","type":"audio"}`) {
		t.Error(s)
	}
	if s := run("claude-code", good); strings.Contains(s, `"name":"ecouter"`) {
		t.Error("offered to an agent that cannot hear")
	}
	for _, p := range []string{text, out, link, dir + "/../c.webm", filepath.Join(dir, "gone.webm"), ""} {
		if s := run("codex", p); !strings.Contains(s, `"isError":true`) || strings.Contains(s, "c291bmQ=") {
			t.Errorf("%s: %s", p, s)
		}
	}
}
