package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/tungsten-w/clawd-office/internal/agentd"
)

// unitTemplate is the systemd *user* unit written by install-agent.
const unitTemplate = `# Installed by "clawd-office install-agent".
[Unit]
Description=clawd-office agent (Claude Code activity over NetBird)
After=network-online.target

[Service]
ExecStart=%s
# NetBird may come up after us: retry until wt0 has an address.
Restart=always
RestartSec=10
# Speech is written while it is spoken, even next to a video encoder.
CPUWeight=1000
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
# Except the config folder: the web office saves its decoration (deco.json) there.
ReadWritePaths=-%%h/.config/clawd-office
# No PrivateTmp: the tmux sockets in /tmp/tmux-UID are needed to type into
# sessions (only with a talk.token, see README).
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
LockPersonality=yes
MemoryDenyWriteExecute=yes

[Install]
WantedBy=default.target
`

// runInstall copies this binary to ~/.local/bin, writes the user unit and
// enables it. Everything stays in the user's home: no root needed.
func runInstall(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("install-agent", flag.ExitOnError)
	withWeb := fs.Bool("web", false, "also serve the web office from this machine")
	dry := fs.Bool("dry-run", false, "print what would be done")
	var deny multiFlag
	fs.Var(&deny, "deny-ip", "source IP to refuse (repeatable), e.g. a mesh peer that must not see agent activity")
	httpsPort := fs.Int("https-port", 0, "with --web: also serve over https on this port, needed for the microphone")
	var trust multiFlag
	fs.Var(&trust, "trust", "with --web: talk to the agents without the token from these devices (mesh, IP or CIDR, repeatable)")
	fs.Parse(args)
	if _, err := agentd.ParseIPs(deny); err != nil {
		return err
	}
	if _, err := agentd.InterfaceIPv4("wt0"); err != nil {
		fmt.Fprintln(os.Stderr, "attention :", err, "— le service réessaiera toutes les 10 s")
	}

	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	bin := filepath.Join(home, ".local", "bin", "clawd-office")
	unitPath := filepath.Join(home, ".config", "systemd", "user", "clawd-office-agent.service")

	cmd := []string{"%h/.local/bin/clawd-office", "agent"}
	if *withWeb {
		cmd = append(cmd, "--web")
	}
	if *httpsPort != 0 {
		cmd = append(cmd, "--https-port", fmt.Sprint(*httpsPort))
	}
	for _, t := range trust {
		cmd = append(cmd, "--trust", t)
	}
	for _, d := range deny {
		cmd = append(cmd, "--deny-ip", d)
	}
	unit := fmt.Sprintf(unitTemplate, strings.Join(cmd, " "))

	fmt.Printf("binaire : %s\nunité   : %s\ncommande: %s\n", bin, unitPath, strings.Join(cmd, " "))
	if *dry {
		fmt.Print("\n" + unit)
		return nil
	}
	if err := copyExe(self, bin); err != nil {
		return err
	}
	if dir, err := os.UserConfigDir(); err == nil {
		os.MkdirAll(filepath.Join(dir, "clawd-office"), 0o700) // ReadWritePaths needs it to exist
	}
	if err := os.MkdirAll(filepath.Dir(unitPath), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(unitPath, []byte(unit), 0o644); err != nil {
		return err
	}
	for _, c := range [][]string{{"daemon-reload"}, {"enable", "clawd-office-agent"}, {"restart", "clawd-office-agent"}} {
		out, err := exec.CommandContext(ctx, "systemctl", append([]string{"--user"}, c...)...).CombinedOutput()
		if err != nil {
			return fmt.Errorf("systemctl --user %s: %v\n%s", strings.Join(c, " "), err, out)
		}
	}
	fmt.Println("\n✓ clawd-office agent installé et démarré.")
	if out, _ := exec.CommandContext(ctx, "loginctl", "show-user", os.Getenv("USER"), "-p", "Linger").Output(); !strings.Contains(string(out), "Linger=yes") {
		fmt.Println("  Pour qu'il démarre au boot sans session ouverte : sudo loginctl enable-linger $USER")
	}
	return nil
}

func copyExe(src, dst string) error {
	if s, _ := filepath.EvalSymlinks(src); s != "" {
		if d, _ := filepath.EvalSymlinks(dst); d == s {
			return nil // already installed in place
		}
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".new"
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	// Rename over the old file so a running daemon keeps its inode.
	return errors.Join(os.Rename(tmp, dst))
}
