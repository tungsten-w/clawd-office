package main

import (
	"context"
	"crypto/tls"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/agentd"
	"github.com/tungsten-w/clawd-office/internal/chat"
	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/codexrpc"
	"github.com/tungsten-w/clawd-office/internal/config"
	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/office"
	"github.com/tungsten-w/clawd-office/internal/talk"
	"github.com/tungsten-w/clawd-office/internal/voice"
	"github.com/tungsten-w/clawd-office/internal/web"
)

func runAgent(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("agent", flag.ExitOnError)
	listen := fs.String("listen", "", "exact ip:port to bind (wildcards are refused); default: NetBird interface IP")
	iface := fs.String("iface", "wt0", "NetBird interface name")
	port := fs.Int("port", agentd.DefaultPort, "port on the NetBird interface")
	interval := fs.Duration("interval", time.Second, "how often to rescan local sessions")
	claudeDir := fs.String("claude-dir", "", "Claude Code directory (default ~/.claude)")
	codexDir := fs.String("codex-dir", "", "Codex home (default $CODEX_HOME or ~/.codex, - disables)")
	opencodeDir := fs.String("opencode-dir", "", "OpenCode state dir with service.json (default ~/.local/state/opencode, - disables)")
	withWeb := fs.Bool("web", false, "also serve the web office (/) and the whole mesh (/mesh) on the same port")
	cfgPath := fs.String("config", config.DefaultPath(), "agents.toml used by --web for names and roles")
	tokenPath := fs.String("talk-token", talk.DefaultTokenPath(), "shared token file that enables reading and typing into sessions from the web office (absent: off)")
	var deny multiFlag
	fs.Var(&deny, "deny-ip", "refuse requests from this source IP (repeatable or comma list), e.g. a mesh peer that must not see activity")
	httpsPort := fs.Int("https-port", 0, "with --web, also serve over https on this port: browsers only open the microphone there (0: off)")
	voiceDir := fs.String("voice-dir", voice.DefaultDir(), "speech recognition files (see scripts/install-voice.sh)")
	var trust multiFlag
	fs.Var(&trust, "trust", "with --web, devices that may talk to the agents without the token: mesh (every NetBird peer but --deny-ip), an IP or a CIDR (repeatable or comma list)")
	fs.Parse(args)
	denyIPs, err := agentd.ParseIPs(deny)
	if err != nil {
		return err
	}

	var meshNet *net.IPNet
	if len(trust) > 0 {
		meshNet, _ = agentd.InterfaceNet(*iface) // nil: refused below if needed
	}
	gate := talk.Gate{TokenPath: *tokenPath}
	if gate.Trusted, err = talk.ParseTrust(trust, meshNet); err != nil {
		return err // NetBird not up yet: the unit retries
	}
	if len(gate.Trusted) > 0 { // still used between machines
		if _, err := talk.NewToken(*tokenPath); err != nil {
			return err
		}
	}

	addr, err := agentd.ListenAddr(*listen, *iface, *port)
	if err != nil {
		return err
	}
	opts := claudestate.Options{ClaudeDir: *claudeDir, CodexDir: *codexDir, OpenCodeDir: *opencodeDir}
	srv := agentd.New(func(now time.Time) (claudestate.Snapshot, error) {
		return claudestate.Scan(opts, now)
	}, *interval)

	mux := http.NewServeMux()
	srv.Register(mux)
	ts := &talk.Service{Opts: opts, TokenPath: *tokenPath}
	if dir := opts.CodexHome(); dir != "" {
		ts.Codex = &codexrpc.Client{Socket: codexrpc.SocketIn(dir)}
	}
	ts.Register(mux)
	mode := ""
	if *withWeb {
		host, _ := os.Hostname()
		host, _, _ = strings.Cut(host, ".")
		ip, _, _ := net.SplitHostPort(addr)
		agg := mesh.New(*port, *cfgPath, host, ip)
		srv.OnChange = agg.SetLocal
		web.Register(mux, agg, mux, gate)
		box := chat.New(agg, mux, gate)
		box.Register(mux)
		go agg.Run(ctx)
		go box.Run(ctx)
		of := office.New(func() mesh.View { return agg.Build(time.Now()) }, box.Notice, office.DefaultPath(*tokenPath))
		of.Launch = func(swarm string) error { return launchEngine("http://"+addr, swarm) }
		of.Claude = opts.ClaudeHome()
		of.Register(mux, gate)
		vs := &voice.Service{Dir: *voiceDir, Gate: gate, HTTPSPort: *httpsPort}
		vs.Register(mux)
		if *httpsPort != 0 {
			cert, err := voice.Certificate(filepath.Dir(*tokenPath), net.ParseIP(ip), host)
			if err != nil {
				return fmt.Errorf("https: %w", err)
			}
			go func() {
				// Without it the rest still works: no reason to stop.
				if err := agentd.ServeTLS(ctx, net.JoinHostPort(ip, strconv.Itoa(*httpsPort)), agentd.Deny(mux, denyIPs...), &tls.Config{Certificates: []tls.Certificate{cert}}); err != nil {
					log.Printf("https off: %v", err)
				}
			}()
		}
		mode = fmt.Sprintf(", web office on /, %d trusted network(s)", len(gate.Trusted))
	}
	srv.Refresh() // serve a real snapshot from the first request
	go srv.Run(ctx)
	talkMode := "talk off"
	if talk.ReadToken(*tokenPath) != "" {
		talkMode = "talk ON (token " + *tokenPath + ")"
	}
	log.Printf("clawd-office agent %s listening on http://%s (%s, %d denied IP(s)%s)", version, addr, talkMode, len(denyIPs), mode)
	return agentd.Serve(ctx, addr, agentd.Deny(mux, denyIPs...))
}
