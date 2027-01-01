package web

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/tungsten-w/clawd-office/internal/account"
	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

func TestRoutes(t *testing.T) {
	agg := mesh.New(7878, "", "helium", "100.0.0.1")
	agg.Hub.Publish([]byte(`{"machines":[]}`))
	mux := http.NewServeMux()
	Register(mux, agg, http.NotFoundHandler(), talk.Gate{})
	ts := httptest.NewServer(mux)
	defer ts.Close()

	cases := []struct{ path, ctype, contains string }{
		{"/", "text/html", "app.js"},
		{"/", "text/html", "/office.webmanifest"},
		{"/dialogue/", "text/html", "/office.webmanifest"},
		{"/office.webmanifest", "manifest+json", "standalone"},
		{"/install.js", "javascript", "/sw.js"},
		{"/sw.js", "javascript", "navigate"},
		{"/office-192.png", "image/png", "PNG"},
		{"/office-512.png", "image/png", "PNG"},
		{"/office-180.png", "image/png", "PNG"},
		{"/office-maskable.png", "image/png", "PNG"},
		{"/app.js", "javascript", "class Room"},
		{"/style.css", "text/css", ".room"},
		{"/deco.js", "javascript", "window.Deco"},
		{"/objects.js", "javascript", "DECO_OBJECTS"},
		{"/sprites/working.json", "application/json", `"frames"`},
		{"/dialogue/", "text/html", "dialogue.js"},
		{"/dialogue", "text/html", "dialogue.js"}, // redirected
		{"/dialogue/dialogue.js", "javascript", "function route"},
		{"/machines.js", "javascript", "assignMachineColors"},
		{"/usage/", "text/html", "usage.js"},
		{"/usage/usage.js", "javascript", "/usage.json"},
		{"/dialogue/compose.js", "javascript", "openMenu"},
		{"/dialogue/terminal.js", "javascript", "termType"},
		{"/dialogue/xterm/xterm.mjs", "javascript", "Terminal"},
		{"/dialogue/voice.js", "javascript", "startVoice"},
		{"/dialogue/tape.js", "javascript", "startTape"},
		{"/dialogue/team.js", "javascript", "showTeam"},
		{"/council.js", "javascript", "showCouncil"},
		{"/council.css", "text/css", ".vg-stage"},
		{"/base.js", "javascript", "class Stream"},
		{"/pixels.js", "javascript", "drawClawd"},
		{"/deepseek.js", "javascript", "DEEPSEEK_FRAMES"},
		{"/gemini.js", "javascript", "GEMINI_FRAMES"},
		{"/qwen.js", "javascript", "const Qwen"},
		{"/dialogue/recorder.js", "javascript", "registerProcessor"},
		{"/dialogue/conversation.js", "javascript", "function renderConversation"},
		{"/dialogue/dialogue.css", "text/css", ".talk-body"},
		{"/mesh", "application/json", `"machines"`},
	}
	for _, c := range cases {
		res, err := http.Get(ts.URL + c.path)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != 200 || !strings.Contains(res.Header.Get("Content-Type"), c.ctype) || !strings.Contains(string(b), c.contains) {
			t.Errorf("%s: %d %q (%d bytes)", c.path, res.StatusCode, res.Header.Get("Content-Type"), len(b))
		}
	}
	// Licence files of the artwork are not served as sprites.
	if res, _ := http.Get(ts.URL + "/sprites/LICENSE-ART"); res.StatusCode != 404 {
		t.Errorf("LICENSE-ART served: %d", res.StatusCode)
	}
}

func TestTalkProxy(t *testing.T) {
	agg := mesh.New(7878, "", "helium", "100.0.0.1")
	tokPath := t.TempDir() + "/talk.token"
	local := http.NewServeMux()
	local.HandleFunc("GET /talk/{sid}/screen", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "local "+r.PathValue("sid")) })
	mux := http.NewServeMux()
	Register(mux, agg, local, talk.Gate{TokenPath: tokPath})
	ts := httptest.NewServer(mux)
	defer ts.Close()
	get := func(path, tok string) (int, string) {
		req, _ := http.NewRequest("GET", ts.URL+path, nil)
		req.Header.Set("X-Clawd-Token", tok)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		return res.StatusCode, string(b)
	}
	if c, _ := get("/mesh/talk/helium/abcdefgh-1/screen", "x"); c != 404 {
		t.Errorf("no token file: %d", c)
	}
	os.WriteFile(tokPath, []byte("0123456789abcdef0123\n"), 0o600)
	if c, _ := get("/mesh/talk/helium/abcdefgh-1/screen", "nope"); c != 401 {
		t.Errorf("bad token: %d", c)
	}
	if c, b := get("/mesh/talk/helium/abcdefgh-1/screen", "0123456789abcdef0123"); c != 200 || b != "local abcdefgh-1" {
		t.Errorf("self: %d %q", c, b)
	}
	if c, _ := get("/mesh/talk/iron/abcdefgh-1/screen", "0123456789abcdef0123"); c != 404 {
		t.Errorf("unknown machine: %d", c)
	}
}

func TestDeco(t *testing.T) {
	agg := mesh.New(7878, "", "helium", "100.0.0.1")
	tokPath := t.TempDir() + "/talk.token"
	mux := http.NewServeMux()
	Register(mux, agg, http.NotFoundHandler(), talk.Gate{TokenPath: tokPath})
	ts := httptest.NewServer(mux)
	defer ts.Close()
	do := func(method, body, tok string) (int, string) {
		req, _ := http.NewRequest(method, ts.URL+"/deco", strings.NewReader(body))
		req.Header.Set("X-Clawd-Token", tok)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		return res.StatusCode, string(b)
	}
	if c, b := do("GET", "", ""); c != 200 || b != `{"rooms":{}}` {
		t.Errorf("empty: %d %q", c, b)
	}
	room := `{"rooms":{"office":{"moves":{"couch#0":{"x":40,"y":80}}}}}`
	if c, _ := do("PUT", room, ""); c != 204 {
		t.Errorf("no token file, save: %d", c)
	}
	if c, b := do("GET", "", ""); c != 200 || !strings.Contains(b, `"couch#0"`) {
		t.Errorf("saved: %d %q", c, b)
	}
	if c, _ := do("PUT", `{"rooms":{"office":[1]}}`, ""); c != 400 {
		t.Errorf("bad room: %d", c)
	}
	if c, _ := do("PUT", `nope`, ""); c != 400 {
		t.Errorf("bad json: %d", c)
	}
	// The talk token guards the sessions, not the furniture.
	os.WriteFile(tokPath, []byte("0123456789abcdef0123\n"), 0o600)
	if c, _ := do("PUT", room, ""); c != 204 {
		t.Errorf("save with a talk token around: %d", c)
	}
}

// A trusted device sends no token; the daemon still gets the right one.
func TestTalkProxyTrusted(t *testing.T) {
	tokPath := t.TempDir() + "/talk.token"
	os.WriteFile(tokPath, []byte("0123456789abcdef0123\n"), 0o600)
	local := http.NewServeMux()
	local.HandleFunc("GET /talk/{sid}/screen", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, r.Header.Get(talk.Header)) })
	trust, err := talk.ParseTrust([]string{"127.0.0.1"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	Register(mux, mesh.New(7878, "", "helium", "100.0.0.1"), local, talk.Gate{TokenPath: tokPath, Trusted: trust})
	ts := httptest.NewServer(mux)
	defer ts.Close()
	for ours, want := range map[bool]string{true: "0123456789abcdef0123", false: "bad token\n"} {
		req, _ := http.NewRequest("GET", ts.URL+"/mesh/talk/helium/abcdefgh-1/screen", nil)
		if ours {
			req.Header.Set(talk.Header, "")
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if string(b) != want {
			t.Errorf("our page %v: %q", ours, b)
		}
	}
}

// The accounts of a machine go through the same door as its conversations.
func TestAccountsNeedToken(t *testing.T) {
	tokPath := t.TempDir() + "/talk.token"
	os.WriteFile(tokPath, []byte("0123456789abcdef0123\n"), 0o600)
	local, reached := http.NewServeMux(), 0
	(&talk.Service{TokenPath: tokPath, Accounts: &account.Store{Home: t.TempDir()}}).Register(local)
	mux := http.NewServeMux()
	Register(mux, mesh.New(7878, "", "helium", "100.0.0.1"), http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { reached++; local.ServeHTTP(w, r) }), talk.Gate{TokenPath: tokPath})
	for _, c := range []struct {
		method, path, token string
		want                int
	}{
		{"GET", "accounts", "", 401}, {"POST", "accounts/use", "", 401}, {"POST", "accounts/use", "0123456789abcdef0124", 401},
		{"GET", "accounts", "0123456789abcdef0123", 200}, {"POST", "accounts/use", "0123456789abcdef0123", 404}, // no such account
	} {
		r := httptest.NewRequest(c.method, "/mesh/talk/helium/"+c.path, strings.NewReader(`{"to":"pro1"}`))
		r.Header.Set(talk.Header, c.token)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != c.want {
			t.Errorf("%s %s with %q: %d, want %d", c.method, c.path, c.token, w.Code, c.want)
		}
	}
	if reached != 2 {
		t.Errorf("%d requests got through, want 2", reached)
	}
}
