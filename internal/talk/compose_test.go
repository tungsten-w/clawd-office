package talk

import (
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

func write(t *testing.T, path, s string) {
	t.Helper()
	os.MkdirAll(filepath.Dir(path), 0o755)
	if err := os.WriteFile(path, []byte(s), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestListCommands(t *testing.T) {
	d := t.TempDir()
	c, p := filepath.Join(d, ".claude"), filepath.Join(d, "work", "proj")
	write(t, c+"/skills/deploy/SKILL.md", "---\nname: x\ndescription: >\n  Ship it\n  now\nargument-hint: \"[env]\"\n---\nbody")
	write(t, c+"/skills/hidden/SKILL.md", "---\nuser-invocable: false\n---\n")
	write(t, c+"/commands/sub/old.md", "# Old way\n")
	write(t, c+"/skills/synced/abc/pdf/SKILL.md", "---\ndescription: PDF\n---\n")
	write(t, c+"/skills/synced/.tmp/pdf2/SKILL.md", "x")
	write(t, p+"/.claude/skills/deploy/SKILL.md", "---\ndescription: The project's\n---\n")
	write(t, d+"/plug/commands/go.md", "---\ndescription: Go\n---\n")
	write(t, c+"/plugins/installed_plugins.json", `{"plugins":{"p@m":[{"installPath":"`+d+`/plug"}],"off@m":[{"installPath":"`+d+`/plug"}]}}`)
	write(t, c+"/settings.json", `{"enabledPlugins":{"p@m":true,"off@m":false}}`)
	var got []string
	for _, x := range listCommands(c, p) {
		got = append(got, x.Name+"="+x.Desc+x.Hint)
	}
	if s := strings.Join(got, "|"); s != "anthropic-skills:pdf=PDF|deploy=The project's|old=Old way|p:go=Go" {
		t.Error(s)
	}
	for _, x := range listCommands(c, d) {
		if x.Name == "deploy" && (x.Desc != "Ship it now" || x.Hint != "[env]") {
			t.Errorf("%+v", x)
		}
	}
}

func TestMatchFiles(t *testing.T) {
	all := []string{"docs/main/readme.md", "cmd/main.go", "main.go", "domain.go", "x.txt"}
	if s := strings.Join(matchFiles(all, "Main", 9), " "); s != "main.go cmd/main.go domain.go docs/main/readme.md" {
		t.Error(s)
	}
	if n := len(matchFiles(all, "", 2)); n != 2 {
		t.Error(n)
	}
	d := t.TempDir()
	write(t, d+"/a/b.txt", "")
	write(t, d+"/node_modules/c.txt", "")
	if s := strings.Join(projectFiles(t.Context(), d), " "); s != "a/b.txt" {
		t.Error(s)
	}
}

func TestParseMode(t *testing.T) {
	for in, want := range map[string]string{
		"x\n❯ \n  ⏵⏵ accept edits on (shift+tab to cycle)\n\n": "acceptEdits", "❯\n ⏸ plan mode on": "plan", "❯ \n ? for shortcuts": "default",
		"plan mode on" + strings.Repeat("\nx", 20): "default",
	} {
		if got := parseMode(in); got != want {
			t.Errorf("%q: %s", in, got)
		}
	}
}

func TestShellQuote(t *testing.T) {
	const s = "l'été \\n $HOME `id` \"x\"\n!; "
	for _, sh := range []string{"sh", "bash", "fish"} {
		if _, err := exec.LookPath(sh); err != nil {
			continue
		}
		out, err := exec.Command(sh, "-c", "printf %s "+shellQuote(s)).Output()
		if err != nil || string(out) != s {
			t.Errorf("%s: %q %v", sh, out, err)
		}
	}
	if strings.HasSuffix(shellQuote("a;"), ";") {
		t.Error("tmux would cut there")
	}
}

func TestNewSessionRefusals(t *testing.T) {
	d := t.TempDir()
	tok := filepath.Join(d, "token")
	write(t, tok, "0123456789abcdef")
	mux := http.NewServeMux()
	(&Service{Opts: claudestate.Options{ClaudeDir: d}, TokenPath: tok, Tmux: "/bin/false", SocketDir: d}).Register(mux)
	for body, want := range map[string]int{`{"cwd":"/nope/x"}`: 400, `{"cwd":"relative"}`: 400, `x`: 400} {
		r := httptest.NewRequest("POST", "/talk/new", strings.NewReader(body))
		r.Header.Set(Header, "0123456789abcdef")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want {
			t.Errorf("%s: %d", body, w.Code)
		}
	}
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("POST", "/talk/new", strings.NewReader(`{"cwd":"/"}`)))
	if w.Code != 401 {
		t.Error("no token:", w.Code)
	}
}

func TestRecentDirs(t *testing.T) {
	c, home := t.TempDir(), "/usr"
	write(t, c+"/projects/a/1.jsonl", "{\"type\":\"mode\"}\n{\"cwd\":\""+home+"\"}\n")
	write(t, c+"/projects/b/1.jsonl", "{\"cwd\":\"/etc\"}\n")
	write(t, c+"/projects/c/1.jsonl", "{\"cwd\":\"/gone/away\"}\n")
	os.Chtimes(c+"/projects/a/1.jsonl", time.Now(), time.Now().Add(-time.Hour))
	if s := strings.Join(recentDirs(c, 5), " "); s != "/etc /usr" {
		t.Error(s)
	}
}
