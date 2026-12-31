package talk

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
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

func moveHost(t *testing.T) (*Service, *httptest.Server, string) {
	d := t.TempDir()
	must(t, os.MkdirAll(filepath.Join(d, "conf"), 0o700))
	must(t, os.MkdirAll(filepath.Join(d, "work"), 0o755))
	p := filepath.Join(d, "conf", "talk.token")
	must(t, os.WriteFile(p, []byte(tok), 0o600))
	bin := filepath.Join(d, "agent")
	must(t, os.WriteFile(bin, []byte("#!/bin/sh\npwd > "+d+"/args.new\nprintf '%s\\n' \"$@\" >> "+d+"/args.new\nmv "+d+"/args.new "+d+"/args\nsleep 5\n"), 0o755))
	s := &Service{Opts: claudestate.Options{ClaudeDir: d, CodexDir: filepath.Join(d, "codex"), OpenCodeDir: "-"}, TokenPath: p, SocketDir: d}
	s.bins.Store("claude", bin)
	s.bins.Store("codex", bin)
	mux := http.NewServeMux()
	s.Register(mux)
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)
	return s, ts, d
}

func TestMove(t *testing.T) {
	const id, thread = "aaaaaaaa-0000-4000-8000-000000000001", "01a2be6c-a1c3-7f00-8c23-38f0605a98c3"
	const roll = "rollout-2026-12-01T10-00-00-" + thread + ".jsonl"
	line := func(text string) string {
		return `{"type":"user","sessionId":"` + id + `","cwd":"/home/other","entrypoint":"cli","message":{"content":"` + text + `"}}` + "\n"
	}
	codex := `{"type":"session_meta","payload":{"id":"` + thread + `","cwd":"/home/other","originator":"codex-tui"}}
{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Go"}]}}
`
	_, from, a := moveHost(t)
	to, dest, b := moveHost(t)
	must(t, os.MkdirAll(filepath.Join(a, "projects/-home-other"), 0o755))
	out := filepath.Join(a, "projects/-home-other", id+".jsonl")
	must(t, os.WriteFile(out, []byte(line("Remember plum")), 0o600))

	get := func(ts *httptest.Server, path string, v any) int {
		res, body := do(t, ts, "GET", path, tok, "")
		if v != nil {
			json.Unmarshal([]byte(body), v)
		}
		return res.StatusCode
	}
	send := func(sid, agent, name, body, sum string) (int, string) {
		if sum == "" {
			h := sha256.Sum256([]byte(body))
			sum = hex.EncodeToString(h[:])
		}
		req, _ := http.NewRequest("POST", dest.URL+"/talk/move/"+sid+"/file?agent="+agent+"&name="+name, strings.NewReader(body))
		req.Header.Set(Header, tok)
		req.Header.Set(SumHeader, sum)
		res, err := http.DefaultClient.Do(req)
		must(t, err)
		defer res.Body.Close()
		buf := make([]byte, 500)
		n, _ := res.Body.Read(buf)
		return res.StatusCode, string(buf[:n])
	}
	for _, p := range []string{"/talk/move", "/talk/move/" + id + "/info", "/talk/move/" + id + "/file"} {
		if res, _ := do(t, from, "GET", p, "", ""); res.StatusCode != 401 {
			t.Error("open to all:", p)
		}
	}
	for _, p := range []string{"file", "open", "gone"} {
		if res, _ := do(t, dest, "POST", "/talk/move/"+id+"/"+p, "wrong-token-0123456789", "{}"); res.StatusCode != 401 {
			t.Error("open to all:", p)
		}
	}
	var bag Baggage
	if c := get(from, "/talk/move/"+id+"/info", &bag); c != 200 || bag.Agent != "claude" || bag.Sum == "" || bag.Name != id+".jsonl" || bag.Cwd != "/home/other" {
		t.Fatal(c, bag)
	}
	// What is not that conversation does not come in, and names are no paths.
	for what, x := range map[string][5]string{
		"sum":     {id, "claude", bag.Name, line("x"), strings.Repeat("0", 64)},
		"other":   {id, "claude", bag.Name, strings.ReplaceAll(line("x"), id, "bbbbbbbb-0000-4000-8000-000000000001"), ""},
		"json":    {id, "claude", bag.Name, line("x") + "rm -rf\n", ""},
		"path":    {id, "claude", "..%2F..%2Fsettings.json", line("x"), ""},
		"agent":   {id, "opencode", bag.Name, line("x"), ""},
		"thread":  {"codex-" + thread, "codex", strings.Replace(roll, "01a2", "01a3", 1), codex, ""},
		"shell":   {"codex-" + thread, "codex", "rollout-$(id)-" + thread + ".jsonl", codex, ""},
		"idmatch": {"settings-json", "claude", "settings-json.jsonl", line("x"), ""},
	} {
		if c, e := send(x[0], x[1], x[2], x[3], x[4]); c != 400 {
			t.Error(what, c, e)
		}
	}
	old := moveMax
	moveMax = 50
	if c, _ := send(id, "claude", bag.Name, line("x"), ""); c != 413 {
		t.Error("too big:", c)
	}
	moveMax = old
	if l, _ := os.ReadDir(filepath.Join(b, "conf", "moves")); len(l) != 0 {
		t.Error("something stayed:", l)
	}
	open := func(sid, dir string) (int, string) {
		res, body := do(t, dest, "POST", "/talk/move/"+sid+"/open", tok, `{"dir":"`+dir+`","from":"neon","to":"helium"}`)
		return res.StatusCode, body
	}
	work := filepath.Join(b, "work")
	if c, _ := open(id, work); c != 409 {
		t.Error("nothing has arrived:", c)
	}
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("no tmux")
	}
	must(t, exec.Command("tmux", "-S", filepath.Join(b, "default"), "-f", "/dev/null", "new-session", "-d", "-s", "keep", "sleep", "60").Run())
	defer exec.Command("tmux", "-S", filepath.Join(b, "default"), "kill-server").Run()
	args := func() string {
		for range 100 {
			if x, err := os.ReadFile(filepath.Join(b, "args")); err == nil {
				os.Remove(filepath.Join(b, "args"))
				return string(x)
			}
			time.Sleep(50 * time.Millisecond)
		}
		return ""
	}
	_, body := do(t, from, "GET", "/talk/move/"+id+"/file", tok, "")
	if c, e := send(id, "claude", bag.Name, body, bag.Sum); c != 204 {
		t.Fatal(c, e)
	}
	if c, _ := open(id, filepath.Join(b, "nowhere")); c != 400 {
		t.Error("no such folder:", c)
	}
	if c, e := open(id, work); c != 200 {
		t.Fatal(c, e)
	}
	if x := args(); !strings.HasPrefix(x, work+"\n--resume\n"+id+"\n--\nThe user moved this session from the machine “neon”") {
		t.Errorf("%q", x)
	}
	place, _ := claudestate.PlaceOf(to.Opts, "claude", id, bag.Name, work)
	x, err := os.ReadFile(place)
	st, _ := os.Stat(place)
	if err != nil || string(x) != line("Remember plum") || st.Mode().Perm() != 0o600 {
		t.Fatal(err, string(x), st)
	}
	// It is at home there: called back later, it works in its new folder.
	var h struct{ Former Former }
	get(dest, "/talk/former/"+id+"/history", &h)
	if h.Former.Cwd != work || h.Former.Why != "" {
		t.Errorf("%+v", h.Former)
	}
	// And no longer here.
	if res, _ := do(t, from, "POST", "/talk/move/"+id+"/gone", tok, `{"to":"helium"}`); res.StatusCode != 204 {
		t.Fatal(res.StatusCode)
	}
	if res, e := do(t, from, "POST", "/talk/former/"+id+"/rehire", tok, `{}`); res.StatusCode != 409 || !strings.Contains(e, "moved to helium") {
		t.Error("it runs twice:", res.StatusCode, e)
	}
	// Later it comes again, longer: the old one is kept. One that went its own
	// way is never replaced.
	longer := line("Remember plum") + line("And pear")
	send(id, "claude", bag.Name, longer, "")
	if c, e := open(id, work); c != 200 {
		t.Fatal(c, e)
	}
	args()
	if x, _ := os.ReadFile(place); string(x) != longer {
		t.Error(string(x))
	}
	if x, _ := os.ReadFile(place + ".before-move"); string(x) != line("Remember plum") {
		t.Error(string(x))
	}
	send(id, "claude", bag.Name, line("Remember fig")+line("x")+line("y"), "")
	if c, e := open(id, work); c != 409 || !strings.Contains(e, "another version") {
		t.Error(c, e)
	}
	if x, _ := os.ReadFile(place); string(x) != longer {
		t.Error("replaced:", string(x))
	}

	if c, e := send("codex-"+thread, "codex", roll, codex, ""); c != 204 {
		t.Fatal(c, e)
	}
	if c, e := open("codex-"+thread, work); c != 200 {
		t.Fatal(c, e)
	}
	if x := args(); !strings.HasPrefix(x, work+"\n--no-daemon\nresume\n-C\n"+work+"\n"+thread+"\n--\nThe user moved") || strings.Contains(x, "trust") {
		t.Errorf("%q", x)
	}
	if x, _ := os.ReadFile(filepath.Join(b, "codex/sessions/2026/12/01", roll)); string(x) != codex {
		t.Error(string(x))
	}
}
