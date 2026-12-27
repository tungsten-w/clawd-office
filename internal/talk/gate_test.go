package talk

import (
	"net"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestGate(t *testing.T) {
	p := filepath.Join(t.TempDir(), "talk.token")
	_, mesh, _ := net.ParseCIDR("100.64.0.0/16")
	nets, err := ParseTrust([]string{"mesh,10.0.0.7"}, mesh)
	must(t, err)
	check := func(g Gate, from, host, tokHdr string) bool {
		r := httptest.NewRequest("POST", "http://x/", nil)
		r.RemoteAddr, r.Host = from+":999", host
		if tokHdr != "-" {
			r.Header.Set(Header, tokHdr)
		}
		a, _ := g.Authorized(r)
		return a
	}
	g, self := Gate{p, nets}, "100.64.0.1:7878"
	if check(g, "100.64.0.2", self, "") {
		t.Error("open while the feature is off")
	}
	must(t, os.WriteFile(p, []byte(tok), 0o600))
	for _, c := range []struct {
		name, from, host, hdr string
		want                  bool
	}{
		{"mesh device", "100.64.0.2", self, "", true},
		{"old token left in the browser", "100.64.0.2", self, "old", true},
		{"machine name", "100.64.0.2", "helium:7878", "", true},
		{"netbird name", "100.64.0.2", "helium.netbird.cloud:7878", "", true},
		{"single address", "10.0.0.7", self, "", true},
		{"LAN or container", "172.17.0.2", self, "", false},
		{"anyone with the token", "172.17.0.2", self, tok, true},
		{"other web site", "100.64.0.2", self, "-", false},
		{"rebound domain", "100.64.0.2", "helium.evil.com:7878", "", false},
	} {
		if got := check(g, c.from, c.host, c.hdr); got != c.want {
			t.Errorf("%s: %v", c.name, got)
		}
	}
	if check(Gate{TokenPath: p}, "100.64.0.2", self, "") {
		t.Error("trusting without --trust")
	}
	for _, bad := range []string{"any", "evil.com", "100.64"} {
		if _, err := ParseTrust([]string{bad}, mesh); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
	if _, err := ParseTrust([]string{"mesh"}, nil); err == nil {
		t.Error("mesh without an interface")
	}
}
