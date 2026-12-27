package voice

import (
	"encoding/binary"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

func wav(n int) []byte {
	b := make([]byte, 44+n)
	copy(b, "RIFF")
	copy(b[8:], "WAVEfmt ")
	copy(b[36:], "data")
	le := binary.LittleEndian
	le.PutUint32(b[4:], uint32(36+n))
	le.PutUint32(b[16:], 16)
	le.PutUint16(b[20:], 1)
	le.PutUint16(b[22:], 1)
	le.PutUint32(b[24:], rate)
	le.PutUint32(b[28:], rate*2)
	le.PutUint16(b[32:], 2)
	le.PutUint16(b[34:], 16)
	le.PutUint32(b[40:], uint32(n))
	return b
}

func TestTranscribe(t *testing.T) {
	d := t.TempDir()
	for _, p := range []string{"bin", "lib", "model"} {
		os.MkdirAll(filepath.Join(d, p), 0o755)
	}
	tok := filepath.Join(d, "talk.token")
	os.WriteFile(tok, []byte("0123456789abcdef0123"), 0o600)
	s := &Service{Dir: d, Gate: talk.Gate{TokenPath: tok}, HTTPSPort: 7879}
	mux := http.NewServeMux()
	s.Register(mux)
	do := func(m, p, token string, body []byte) (int, string) {
		r := httptest.NewRequest(m, p, strings.NewReader(string(body)))
		r.Header.Set(talk.Header, token)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w.Code, w.Body.String()
	}
	const T = "0123456789abcdef0123"
	if c, _ := do("POST", "/voice", T, wav(100)); c != 404 {
		t.Error("not installed:", c)
	}
	for _, f := range []string{"tokens.txt", "encoder.int8.onnx"} {
		os.WriteFile(filepath.Join(d, "model", f), nil, 0o644)
	}
	// Answers with the size of the file it is given: the sound went through.
	os.WriteFile(s.bin(), []byte("#!/bin/sh\nfor f; do :; done\necho loading\nn=$(/usr/bin/wc -c < $f)\necho \"{\\\"text\\\": \\\" reçu $n\\\", \\\"tokens\\\":[]}\"\n"), 0o755)
	if _, b := do("GET", "/voice", "", nil); !strings.Contains(b, `"ready":true`) || !strings.Contains(b, "7879") {
		t.Error(b)
	}
	if c, b := do("POST", "/voice", T, wav(3200)); c != 200 || b != `{"text":"reçu 3244"}`+"\n" {
		t.Error(c, b)
	}
	if c, _ := do("POST", "/voice", "wrong", wav(100)); c != 401 {
		t.Error("no token:", c)
	}
	for _, bad := range [][]byte{nil, []byte("RIFF"), []byte(strings.Repeat("x", 500)), wav(maxWav), wav(100)[:80]} {
		if c, _ := do("POST", "/voice", T, bad); c != 400 {
			t.Error("bad sound:", c, len(bad))
		}
	}
	os.WriteFile(s.bin(), []byte("#!/bin/sh\nexit 1\n"), 0o755)
	if c, _ := do("POST", "/voice", T, wav(100)); c != 502 {
		t.Error("engine failure:", c)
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
