// Command clawd-office shows the Claude Code agents running across a NetBird
// mesh as animated Clawd heads in a little terminal office.
//
//	clawd-office agent     per-machine daemon (NetBird interface only)
//	clawd-office           the TUI
//	clawd-office --plain   one text line per agent
//	clawd-office install-agent [--web]   install the daemon as a systemd user unit
//	clawd-office install-mcp             connect the agents of this machine to each other
//	clawd-office mcp                     the MCP server they use (stdio)
//	clawd-office appel TOOL ['{...}']    one of its tools, from a shell
//	clawd-office account list|use X      change the Claude account of this machine, without a new login
//	clawd-office talk-token [--set T]    shared token that enables talking to sessions from the web
package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/tungsten-w/clawd-office/internal/agentd"
	"github.com/tungsten-w/clawd-office/internal/web"
)

var version = "dev"

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var err error
	switch {
	case len(os.Args) == 2 && os.Args[1] == "demo":
		const addr = "127.0.0.1:17897"
		fmt.Println("Local demo on http://" + addr + "/?demo")
		err = agentd.Serve(ctx, addr, web.Demo())
	case len(os.Args) > 1 && os.Args[1] == "agent":
		err = runAgent(ctx, os.Args[2:])
	case len(os.Args) > 1 && os.Args[1] == "install-agent":
		err = runInstall(ctx, os.Args[2:])
	case len(os.Args) > 1 && os.Args[1] == "talk-token":
		err = runToken(os.Args[2:])
	case len(os.Args) > 1 && os.Args[1] == "account":
		err = runAccount(os.Args[2:])
	case len(os.Args) > 1 && os.Args[1] == "mcp":
		err = runMCP(ctx, os.Stdin, os.Stdout)
	case len(os.Args) == 3 && os.Args[1] == "essaim-moteur":
		err = runEngine(ctx, os.Args[2])
	case len(os.Args) > 1 && os.Args[1] == "appel":
		err = runCall(ctx, os.Args[2:])
	case len(os.Args) == 3 && os.Args[1] == "hook" && os.Args[2] == "vote":
		runVoteHook(ctx, os.Stdin, os.Stdout)
	case len(os.Args) > 1 && os.Args[1] == "hook":
		runHook(ctx, os.Stdin, os.Stdout) // never in the way of a session
	case len(os.Args) > 1 && os.Args[1] == "install-mcp":
		err = runInstallMCP(ctx, os.Args[2:])
	case len(os.Args) > 1 && (os.Args[1] == "version" || os.Args[1] == "--version"):
		fmt.Println("clawd-office", version)
	default:
		err = runViewer(ctx, os.Args[1:])
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "clawd-office:", err)
		os.Exit(1)
	}
}
