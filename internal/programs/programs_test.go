package programs

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestFind(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("PATH", "/usr/bin:/bin")
	put := func(p, text string) string {
		p = filepath.Join(home, p)
		os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, []byte(text), 0o755); err != nil {
			t.Fatal(err)
		}
		return p
	}
	// A shell that says hello, and knows a folder that nobody else does.
	odd := put("odd/bin/opencode", "#!/bin/sh\n")
	t.Setenv("SHELL", put("shell", "#!/bin/sh\necho hello\nPATH="+filepath.Dir(odd)+":$PATH\nexport PATH\nshift\nexec /bin/sh \"$@\"\n"))
	npm := put(".npm-global/bin/claude", "#!/bin/sh\n")
	if p := Find(t.Context(), "claude"); p != npm {
		t.Errorf("claude of npm: %q", p)
	}
	if p := Find(t.Context(), "opencode"); p != odd {
		t.Errorf("opencode, only known by the shell: %q", p)
	}
	if p := Find(t.Context(), "clawd-nothing"); p != "" {
		t.Error("found", p)
	}
	put(".local/bin/clawd-nothing", "#!/bin/sh\n")
	if Find(t.Context(), "clawd-nothing") == "" {
		t.Error("installed since, and not seen")
	}
	p := Path(t.Context(), "claude")
	if !strings.HasPrefix(p, filepath.Dir(npm)+":/usr/bin") || !strings.HasSuffix(p, filepath.Dir(odd)) && !strings.Contains(p, filepath.Dir(odd)+":") {
		t.Error(p)
	}
}
