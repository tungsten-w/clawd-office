package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"text/tabwriter"
	"time"

	tea "github.com/charmbracelet/bubbletea"

	"github.com/tungsten-w/clawd-office/internal/agentd"
	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/client"
	"github.com/tungsten-w/clawd-office/internal/config"
	"github.com/tungsten-w/clawd-office/internal/discovery"
	"github.com/tungsten-w/clawd-office/internal/sprites"
	"github.com/tungsten-w/clawd-office/internal/tui"
)

type multiFlag []string

func (m *multiFlag) String() string     { return strings.Join(*m, ",") }
func (m *multiFlag) Set(v string) error { *m = append(*m, v); return nil }

// target is one machine to watch.
type target struct {
	machine string
	ip      string
	addr    string // daemon ip:port, empty for in-process local scanning
	self    bool
}

func runViewer(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("clawd-office", flag.ExitOnError)
	plain := fs.Bool("plain", false, "print one line per agent and exit (for scripts and watch)")
	cfgPath := fs.String("config", config.DefaultPath(), "agents.toml path")
	port := fs.Int("port", 0, "daemon port (default: config, then 7878)")
	local := fs.Bool("local", false, "only this machine, read ~/.claude directly (no network)")
	noNetbird := fs.Bool("no-netbird", false, "skip NetBird discovery (use --peer / config peers)")
	all := fs.Bool("all", false, "also show machines whose daemon is unreachable")
	ansi256 := fs.Bool("256", false, "force 256 colours instead of truecolor")
	var peers multiFlag
	fs.Var(&peers, "peer", "extra daemon ip:port (repeatable)")
	fs.Usage = func() {
		fmt.Fprintf(fs.Output(), "usage:\n  clawd-office [flags]        TUI\n  clawd-office --plain        one line per agent\n  clawd-office agent [flags]  per-machine daemon (see `clawd-office agent -h`)\n  clawd-office install-agent  install the daemon as a systemd user unit\n\nflags:\n")
		fs.PrintDefaults()
	}
	fs.Parse(args)

	cfg, err := config.Load(*cfgPath)
	if err != nil {
		return fmt.Errorf("config %s: %w", *cfgPath, err)
	}
	p := *port
	if p == 0 {
		p = cfg.Port
	}
	if p == 0 {
		p = agentd.DefaultPort
	}

	targets, warn := resolveTargets(ctx, *local, *noNetbird, append(cfg.Peers, peers...), p, cfg.Fallback)
	if warn != "" {
		fmt.Fprintln(os.Stderr, "clawd-office:", warn)
	}

	if *plain {
		return runPlain(ctx, os.Stdout, os.Stderr, targets, cfg)
	}
	profile := sprites.TrueColor
	if *ansi256 || !truecolorTerm() {
		profile = sprites.ANSI256
	}
	return runTUI(ctx, targets, cfg, profile, *all)
}

func truecolorTerm() bool {
	ct := strings.ToLower(os.Getenv("COLORTERM"))
	return ct == "truecolor" || ct == "24bit"
}

func resolveTargets(ctx context.Context, local, noNetbird bool, extra []string, port int, fallback map[string]string) ([]target, string) {
	host, _ := os.Hostname()
	host, _, _ = strings.Cut(host, ".")
	if local {
		return []target{{machine: host, self: true}}, ""
	}
	var ts []target
	warn := ""
	if !noNetbird {
		ms, err := discovery.Netbird(ctx)
		ms = discovery.WithFallback(ms, fallback)
		if err != nil && len(ms) == 0 {
			warn = "NetBird discovery failed (" + err.Error() + "), showing this machine only"
		}
		for _, m := range ms {
			ts = append(ts, target{machine: m.Name, ip: m.IP, addr: net.JoinHostPort(m.IP, strconv.Itoa(port)), self: m.Self})
		}
	}
	if len(ts) == 0 || !ts[0].self {
		ts = append([]target{{machine: host, self: true}}, ts...)
	}
	for _, e := range extra {
		h, _, err := net.SplitHostPort(e)
		if err != nil {
			e = net.JoinHostPort(e, strconv.Itoa(port))
			h, _, _ = net.SplitHostPort(e)
		}
		ts = append(ts, target{machine: h, ip: h, addr: e})
	}
	return ts, warn
}

// localScan reads this machine's state in-process (read-only).
func localScan() (claudestate.Snapshot, error) {
	return claudestate.Scan(claudestate.Options{}, time.Now())
}

// selfAddr decides whether this machine is read via its daemon or directly:
// the daemon is preferred, so the TUI shows exactly what peers see.
func selfAddr(ctx context.Context, t target) string {
	if t.addr == "" {
		return ""
	}
	c, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	if _, err := client.Fetch(c, t.addr); err != nil {
		return ""
	}
	return t.addr
}

func runTUI(ctx context.Context, targets []target, cfg *config.Config, profile sprites.Profile, showOffline bool) error {
	var rooms []*tui.Room
	for i := range targets {
		t := &targets[i]
		if t.self {
			t.addr = selfAddr(ctx, *t)
		}
		key := t.addr
		if key == "" {
			key = "local"
		}
		rooms = append(rooms, &tui.Room{Key: key, Machine: t.machine, IP: t.ip, Local: t.addr == ""})
	}
	m := tui.New(rooms, cfg, profile, showOffline)
	prog := tea.NewProgram(m, tea.WithAltScreen(), tea.WithContext(ctx))

	sctx, cancel := context.WithCancel(ctx)
	defer cancel()
	for _, t := range targets {
		if t.addr == "" {
			go func() {
				tk := time.NewTicker(time.Second)
				defer tk.Stop()
				for {
					s, err := localScan()
					prog.Send(tui.UpdateMsg{Key: "local", Update: client.Update{Snapshot: s, Err: err}})
					select {
					case <-sctx.Done():
						return
					case <-tk.C:
					}
				}
			}()
			continue
		}
		go client.Stream(sctx, t.addr, func(u client.Update) {
			prog.Send(tui.UpdateMsg{Key: t.addr, Update: u})
		})
	}
	_, err := prog.Run()
	if err == tea.ErrProgramKilled && ctx.Err() != nil {
		return nil
	}
	return err
}

type plainResult struct {
	t    target
	snap claudestate.Snapshot
	err  error
}

// runPlain prints one tab-aligned line per agent on w; unreachable machines
// are reported on errw so scripts can parse stdout safely.
func runPlain(ctx context.Context, w, errw io.Writer, targets []target, cfg *config.Config) error {
	res := make([]plainResult, len(targets))
	var wg sync.WaitGroup
	for i, t := range targets {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res[i].t = t
			c, cancel := context.WithTimeout(ctx, 3*time.Second)
			defer cancel()
			if t.addr != "" {
				res[i].snap, res[i].err = client.Fetch(c, t.addr)
			}
			if t.self && (t.addr == "" || res[i].err != nil) {
				res[i].snap, res[i].err = localScan()
			}
		}()
	}
	wg.Wait()

	now := time.Now()
	tw := tabwriter.NewWriter(w, 0, 0, 2, ' ', 0)
	fmt.Fprintln(tw, "MACHINE\tAGENT\tRÔLE\tSERVICE\tÉTAT\tOUTIL\tFICHIER\tDEPUIS")
	var offline []string
	for _, r := range res {
		if r.err != nil {
			offline = append(offline, r.t.machine)
			continue
		}
		for _, a := range r.snap.Agents {
			l := cfg.AgentTyped(r.t.machine, a.Cwd, a.Name, a.Project, a.AgentType)
			since := "-"
			if !a.Since.IsZero() {
				since = tui.Age(now.Sub(a.Since))
			}
			tool := a.Tool
			if a.State == claudestate.Waiting && a.WaitingFor != "" {
				tool = strings.TrimSpace(tool + " (" + a.WaitingFor + ")")
			}
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n", r.t.machine, dash(l.Name), dash(l.Role), dash(l.Service),
				a.State, dash(tool), dash(a.File), since)
		}
	}
	tw.Flush()
	if len(offline) > 0 {
		fmt.Fprintln(errw, "# daemon injoignable :", strings.Join(offline, ", "))
	}
	return nil
}

func dash(s string) string {
	if s == "" {
		return "-"
	}
	return strings.ReplaceAll(s, "\t", " ")
}
