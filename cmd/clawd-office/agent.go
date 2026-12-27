package main

import (
	"context"
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/agentd"
	"github.com/tungsten-w/clawd-office/internal/chat"
	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/codexrpc"
	"github.com/tungsten-w/clawd-office/internal/config"
	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/talk"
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
	withWeb := fs.Bool("web", false, "also serve the web office (/) and the whole mesh (/mesh) on the same port")
	cfgPath := fs.String("config", config.DefaultPath(), "agents.toml used by --web for names and roles")
	tokenPath := fs.String("talk-token", talk.DefaultTokenPath(), "shared token file that enables reading and typing into sessions from the web office (absent: off)")
	var deny multiFlag
	fs.Var(&deny, "deny-ip", "refuse requests from this source IP (repeatable or comma list), e.g. a mesh peer that must not see activity")
	fs.Parse(args)
	denyIPs, err := agentd.ParseIPs(deny)
	if err != nil {
		return err
	}

	addr, err := agentd.ListenAddr(*listen, *iface, *port)
	if err != nil {
		return err
	}
	opts := claudestate.Options{ClaudeDir: *claudeDir, CodexDir: *codexDir}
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
		web.Register(mux, agg, mux, *tokenPath)
		box := chat.New(agg, mux, *tokenPath)
		box.Register(mux)
		go agg.Run(ctx)
		go box.Run(ctx)
		mode = ", web office on /"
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
