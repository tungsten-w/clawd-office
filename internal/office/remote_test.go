package office

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/mesh"
)

// abroad is a world with a second machine, neon, whose daemon is real.
func abroad(t *testing.T) (*world, *Host, *[]string) {
	w := seatWorld(t)
	view := w.s.View
	w.s.View = func() mesh.View {
		v := view()
		v.Machines = append(v.Machines, mesh.Machine{Name: "neon", Online: true}, mesh.Machine{Name: "xenon"}, mesh.Machine{Name: "old", Online: true})
		return v
	}
	w.s.Launch = func(string) error { t.Error("started on the server"); return nil }
	started := &[]string{}
	h := &Host{Claude: t.TempDir(), Seats: t.TempDir(), Models: func() []SeatModel { return []SeatModel{{Provider: "codex", ID: "gpt-neon"}} }}
	h.Launch = func(base, machine, swarm string) error {
		*started = append(*started, base+" "+machine+" "+swarm)
		return nil
	}
	tok := filepath.Join(t.TempDir(), "talk.token")
	os.WriteFile(tok, []byte(token), 0o600)
	mux := http.NewServeMux()
	h.Register(mux, tok)
	srv, old := httptest.NewServer(mux), httptest.NewServer(http.NewServeMux())
	t.Cleanup(srv.Close)
	t.Cleanup(old.Close)
	w.s.Base, w.s.Token = "http://127.0.0.1:7878", func() string { return token }
	w.s.Locate = func(m string) (string, bool, bool) {
		switch m {
		case "helium":
			return "", true, true
		case "neon":
			return strings.TrimPrefix(srv.URL, "http://"), false, true
		case "old":
			return strings.TrimPrefix(old.URL, "http://"), false, true
		}
		return "", false, false
	}
	return w, h, started
}

func TestSwarmElsewhere(t *testing.T) {
	w, h, started := abroad(t)
	q := seatLaunch(4, seat("codex", "gpt-neon", 1), seat("claude", "opus", 3))
	for m, want := range map[string]string{"xenon": "offline", "krypton": "not on the network", "old": "too old"} {
		q["machine"] = m
		if c, e := w.post("/office/essaims", q); c != 502 || !strings.Contains(e, want) {
			t.Error(m, c, e)
		}
	}
	// The models are those of the machine, not of the server.
	q["machine"] = "neon"
	q["sieges"] = []any{seat("codex", "gpt-x", 1)}
	if c, _ := w.post("/office/essaims", q); c != 422 {
		t.Error("a model that neon does not have:", c)
	}
	q["sieges"] = []any{seat("codex", "gpt-neon", 1)}
	if c, e := w.post("/office/essaims", q); c != 204 {
		t.Fatal(c, e)
	}
	if len(*started) != 1 || (*started)[0] != "http://127.0.0.1:7878 neon villa" {
		t.Fatal(*started)
	}
	sw := w.s.st.Swarms[0]
	for _, p := range sw.Auto.Peers {
		if p.Key != "neon/"+p.SID {
			t.Error(p.Key)
		}
	}
	// What a member does there shows here, once.
	p := sw.Auto.Peers[1]
	d := filepath.Join(h.Claude, "projects", "x")
	os.MkdirAll(d, 0o755)
	line := func(id, text string) {
		f, _ := os.OpenFile(filepath.Join(d, p.SID+".jsonl"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
		defer f.Close()
		f.WriteString(`{"type":"assistant","uuid":"` + id + `","timestamp":"2026-12-29T10:00:00Z","message":{"content":[{"type":"text","text":"` + text + `"}]}}` + "\n")
	}
	notes := func() (out []string) {
		if p := w.s.pulls[sw.id()+"/neon"]; p != nil {
			p.next = time.Time{}
		}
		for _, e := range w.s.history(sw) {
			if e.Kind == evNote {
				out = append(out, e.Who+" "+e.Text)
			}
		}
		return out
	}
	line("a", "first")
	if l := notes(); len(l) != 1 || l[0] != p.Name+" first" {
		t.Fatal(l)
	}
	line("b", "second")
	if l := notes(); len(l) != 2 || l[1] != p.Name+" second" {
		t.Fatal(l)
	}
	if l := notes(); len(l) != 2 {
		t.Error("told twice:", l)
	}
	// More than one answer can hold.
	big := strings.Repeat("x", 3900)
	for i := range 700 {
		line("c"+string(rune('A'+i%26))+strings.Repeat("i", i/26), big)
	}
	if l := notes(); len(l) != 702 {
		t.Error("lost some:", len(l))
	}
	// A codex member that speaks shows on neon.
	c := sw.Auto.Peers[0]
	c.Running, sw.Auto.Beat = true, w.now
	if here, there := w.s.OnAir(), w.s.Abroad(); len(here) != 0 || len(there["neon"]) != 1 || there["neon"][0].SessionID != c.SID {
		t.Error(here, there)
	}
	// Resumed there too.
	sw.Auto.Paused = true
	if c, e := w.post("/office/essaims/villa/reprendre", nil); c != 204 || len(*started) != 2 {
		t.Error(c, e, *started)
	}
}

func TestHostRefuses(t *testing.T) {
	_, h, started := abroad(t)
	tok := filepath.Join(t.TempDir(), "talk.token")
	os.WriteFile(tok, []byte(token), 0o600)
	mux := http.NewServeMux()
	h.Register(mux, tok)
	ask := func(path, body, tk string) int {
		r := httptest.NewRequest("POST", path, strings.NewReader(body)) // from 192.0.2.1
		r.Header.Set("X-Clawd-Token", tk)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, r)
		return rec.Code
	}
	for _, x := range []struct {
		body, tk string
		code     int
	}{
		{`{"office":"http://192.0.2.1:7878","machine":"neon","swarm":"villa"}`, "", 401},
		{`{"office":"http://192.0.2.9:7878","machine":"neon","swarm":"villa"}`, token, 403},
		{`{"office":"http://192.0.2.1@192.0.2.9:7878","machine":"neon","swarm":"villa"}`, token, 403},
		{`{"office":"http://192.0.2.1:7878","machine":"neon","swarm":"../x"}`, token, 400},
		{`{"office":"http://192.0.2.1:7878","machine":"neon","swarm":"villa"}`, token, 204},
	} {
		if c := ask("/talk/swarm/start", x.body, x.tk); c != x.code {
			t.Error(x.body, c)
		}
	}
	if len(*started) != 1 {
		t.Error(*started)
	}
	os.WriteFile(filepath.Join(h.Claude, "secret.jsonl"), []byte("x"), 0o600)
	if n := h.news([]wanted{{SID: "../secret"}, {SID: "*"}}); len(n.Members) != 0 || len(h.feeds) != 0 {
		t.Error("reads any file:", n)
	}
}
