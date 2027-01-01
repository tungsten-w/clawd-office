package web

import (
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestDist(t *testing.T) {
	d := t.TempDir()
	os.WriteFile(filepath.Join(d, "linux-amd64"), []byte("prog"), 0o644)
	os.WriteFile(filepath.Join(d, "talk.token"), []byte("secret"), 0o600)
	mux := http.NewServeMux()
	distRoutes(mux, d)
	get := func(host, path string) (int, string) {
		r := httptest.NewRequest("GET", path, nil)
		r.Host = host
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w.Code, w.Body.String()
	}
	if c, b := get("h", "/get/linux-amd64"); c != 200 || b != "prog" {
		t.Error(c, b)
	}
	for _, p := range []string{"/get/linux-arm64", "/get/talk.token", "/get/..%2ftalk.token"} {
		if c, b := get("h", p); c != 404 || strings.Contains(b, "secret") {
			t.Error(p, c, b)
		}
	}
	if c, _ := get(`x"; rm -rf ~;"`, "/get/install.sh"); c != 400 {
		t.Error("a host that is a command:", c)
	}
	c, b := get("10.0.0.1:7878", "/get/install.sh")
	if c != 200 || !strings.Contains(b, `"http://10.0.0.1:7878/get/linux-$a"`) {
		t.Fatal(c, b)
	}
	cmd := exec.Command("sh", "-n")
	cmd.Stdin = strings.NewReader(b)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Error(string(out))
	}
}

// The update gives an old unit the right to write in the config folder, once.
func TestInstallRepairsUnit(t *testing.T) {
	home, bin := t.TempDir(), t.TempDir()
	for name, body := range map[string]string{
		"curl":      "#!/bin/sh\nprintf '#!/bin/sh\\n' > \"$3\"\n", // curl -fsS -o FILE URL
		"systemctl": "#!/bin/sh\nexit 0\n",
		"sleep":     "#!/bin/sh\n",
		"uname":     "#!/bin/sh\necho x86_64\n",
	} {
		if err := os.WriteFile(filepath.Join(bin, name), []byte(body), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	unit := filepath.Join(home, ".config/systemd/user/clawd-office-agent.service")
	os.MkdirAll(filepath.Dir(unit), 0o755)
	os.WriteFile(unit, []byte("[Unit]\nDescription=x\n\n[Service]\nExecStart=%h/.local/bin/clawd-office agent --deny-ip 1.2.3.4\nPrivateTmp=yes\nProtectHome=read-only\n"), 0o644)
	want := "[Unit]\nDescription=x\n\n[Service]\nReadWritePaths=-%h/.config/clawd-office\nExecStart=%h/.local/bin/clawd-office agent --deny-ip 1.2.3.4\nProtectHome=read-only\n"
	for range 2 {
		cmd := exec.Command("sh")
		cmd.Stdin = strings.NewReader(strings.ReplaceAll(installScript, "@HOST@", "h"))
		cmd.Env = []string{"HOME=" + home, "PATH=" + bin + ":" + os.Getenv("PATH")}
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatal(err, string(out))
		}
		if got, _ := os.ReadFile(unit); string(got) != want {
			t.Fatalf("unit:\n%s", got)
		}
	}
}
