package web

import (
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// A machine with an old clawd-office cannot start sessions, and may refuse
// ssh. This server hands out its own programs, with one line to paste there:
//
//	curl -fsS http://<this server>/get/install.sh | sh
//
//	GET /get/install.sh    downloads the program and restarts the daemon
//	GET /get/linux-arm64   the program, from the dist folder
//
// The program is the public one: it holds no secret.

var distRe = regexp.MustCompile(`^linux-(amd64|arm64)$`)

const installScript = `#!/bin/sh
# Updates clawd-office on this machine. Sessions keep running.
set -e
case $(uname -m) in
  x86_64) a=amd64 ;;
  aarch64|arm64) a=arm64 ;;
  *) echo "no clawd-office for $(uname -m)" >&2; exit 1 ;;
esac
bin=$HOME/.local/bin/clawd-office
mkdir -p "$HOME/.local/bin"
curl -fsS -o "$bin.new" "http://@HOST@/get/linux-$a"
chmod 755 "$bin.new"
"$bin.new" --help >/dev/null 2>&1 || [ $? -lt 126 ] || { echo "this program does not run here" >&2; rm -f "$bin.new"; exit 1; }
if systemctl --user cat clawd-office-agent >/dev/null 2>&1; then
  [ ! -e "$bin" ] || cp -p "$bin" "$bin.old"
  mv -f "$bin.new" "$bin"
  # Very old units hide /tmp, where the tmux sockets are.
  unit=$HOME/.config/systemd/user/clawd-office-agent.service
  if grep -q '^PrivateTmp=' "$unit" 2>/dev/null; then
    sed -i '/^PrivateTmp=/d' "$unit"; systemctl --user daemon-reload
  fi
  # Old units cannot write in the config folder: no attachments.
  mkdir -p "$HOME/.config/clawd-office"
  if [ -f "$unit" ] && ! grep -q '^ReadWritePaths=.*clawd-office' "$unit"; then
    sed -i '/^\[Service\]/a ReadWritePaths=-%h/.config/clawd-office' "$unit"; systemctl --user daemon-reload
  fi
  systemctl --user restart clawd-office-agent
else
  "$bin.new" install-agent
  rm -f "$bin.new"
fi
sleep 2
systemctl --user is-active clawd-office-agent >/dev/null && echo "clawd-office is up to date on $(uname -n)"
command -v tmux >/dev/null || echo "tmux is missing here: install it to start sessions from the office"
[ -s "${XDG_CONFIG_HOME:-$HOME/.config}/clawd-office/talk.token" ] || echo "no talk.token here: see clawd-office talk-token, the same as on the other machines"
`

func distRoutes(mux *http.ServeMux, dir string) {
	mux.HandleFunc("GET /get/install.sh", func(w http.ResponseWriter, r *http.Request) {
		if !hostRe.MatchString(r.Host) {
			http.Error(w, "bad host", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Write([]byte(strings.ReplaceAll(installScript, "@HOST@", r.Host)))
	})
	mux.HandleFunc("GET /get/{name}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if !distRe.MatchString(name) {
			http.NotFound(w, r)
			return
		}
		f, err := os.Open(filepath.Join(dir, name))
		if err != nil {
			http.Error(w, "this server has no program for "+name+": build it into "+dir, http.StatusNotFound)
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", "application/octet-stream")
		st, _ := f.Stat()
		http.ServeContent(w, r, "", st.ModTime(), f)
	})
}

// The address goes into a shell script: nothing but a name or an IP.
var hostRe = regexp.MustCompile(`^[A-Za-z0-9.-]{1,253}(:[0-9]{1,5})?$`)
