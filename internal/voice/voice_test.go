package voice

import (
	"bufio"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

func TestLive(t *testing.T) {
	d := t.TempDir()
	for _, p := range []string{"bin", "lib", "live"} {
		os.MkdirAll(filepath.Join(d, p), 0o755)
	}
	const T = "0123456789abcdef0123"
	tok := filepath.Join(d, "talk.token")
	os.WriteFile(tok, []byte(T), 0o600)
	s := &Service{Dir: d, Gate: talk.Gate{TokenPath: tok}, HTTPSPort: 7879}
	mux := http.NewServeMux()
	s.Register(mux)
	srv := httptest.NewServer(mux)
	defer srv.Close()
	do := func(m, p, token, body string) *http.Response {
		r, _ := http.NewRequest(m, srv.URL+p, strings.NewReader(body))
		r.Header.Set(talk.Header, token)
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { res.Body.Close() })
		return res
	}
	if c := do("POST", "/voice/live", T, "").StatusCode; c != 404 {
		t.Error("not installed:", c)
	}
	os.WriteFile(filepath.Join(d, "live", "encoder.onnx"), nil, 0o644)
	// Says each line it hears at once, then how it ended.
	os.WriteFile(s.bin(), []byte("#!/bin/sh\nwhile read l; do echo \"p 0 $l\"; done\necho 'c 0 fin'\n"), 0o755)
	if c := do("POST", "/voice/live", "wrong", "").StatusCode; c != 401 {
		t.Error("no token:", c)
	}
	do("POST", "/voice/warm", T, "")
	do("POST", "/voice/warm", T, "")
	s.mu.Lock()
	ready := s.spare
	s.mu.Unlock()
	if ready == nil {
		t.Fatal("nothing ready")
	}

	res := do("POST", "/voice/live", T, "")
	out := bufio.NewReader(res.Body)
	line := func() string { l, _ := out.ReadString('\n'); return strings.TrimSpace(l) }
	id := strings.TrimPrefix(line(), "s ")
	s.mu.Lock()
	if s.live[id] != ready || s.spare != nil {
		t.Error("the process that was ready is not used")
	}
	s.mu.Unlock()
	send := func(q, body string, want int) {
		t.Helper()
		if c := do("POST", "/voice/live/"+id+"?"+q, T, body).StatusCode; c != want {
			t.Error(q, c)
		}
	}
	send("n=0", "abc\n", 204)
	if l := line(); l != "p 0 abc" { // before the recording ends
		t.Error(l)
	}
	send("n=0", "abc\n", 204) // asked twice, heard once
	send("n=2", "xyz\n", 409)
	send("n=1", "odd", 400)
	send("n=1&end=1", "def\n", 204)
	if a, b, c := line(), line(), line(); a != "p 0 def" || b != "c 0 fin" || c != "" {
		t.Error(a, b, c)
	}

	// Two at once, not three; leaving frees the place.
	a, b := do("POST", "/voice/live", T, ""), do("POST", "/voice/live", T, "")
	if c := do("POST", "/voice/live", T, "").StatusCode; c != 429 {
		t.Error("third:", c)
	}
	a.Body.Close()
	b.Body.Close()
	free := func() bool { s.mu.Lock(); defer s.mu.Unlock(); return len(s.live) == 0 && s.spare == nil }
	for i := 0; i < 100 && !free(); i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if !free() {
		t.Error("the page left, the process stays")
	}
	send("n=0", "ab", 410)

	defer func(d time.Duration) { standby = d }(standby)
	standby = 30 * time.Millisecond
	do("POST", "/voice/warm", T, "")
	for i := 0; i < 100 && !free(); i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if !free() {
		t.Error("still ready long after")
	}
}

func TestCertificate(t *testing.T) {
	d, ip := t.TempDir(), net.ParseIP("100.64.0.1")
	a, err := Certificate(d, ip, "helium")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := Certificate(d, ip, "helium")
	if string(a.Certificate[0]) != string(b.Certificate[0]) {
		t.Error("a new certificate at each start: the browser would ask again")
	}
	c, _ := Certificate(d, net.ParseIP("100.64.0.2"), "helium")
	if string(a.Certificate[0]) == string(c.Certificate[0]) {
		t.Error("wrong address kept")
	}
	if st, _ := os.Stat(filepath.Join(d, "https.pem")); st.Mode().Perm() != 0o600 {
		t.Error(st.Mode())
	}
}
