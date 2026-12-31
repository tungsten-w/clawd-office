package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/tungsten-w/clawd-office/internal/office"
	"github.com/tungsten-w/clawd-office/internal/programs"
)

var swarmName = regexp.MustCompile(`^[\p{L}\p{N}][\p{L}\p{N}._-]{0,39}$`)

func engineUnit(swarm string) string { return fmt.Sprintf("clawd-essaim-%x", swarm) }

// launchEngine starts the engine of a swarm outside our own service: its
// sandbox (read-only home) and its restarts must not reach the sessions.
//
// machine is the name of this one for the office, "" if the host name is right.
func launchEngine(base, machine, swarm string) error {
	if !swarmName.MatchString(swarm) {
		return errors.New("name refused")
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	unit := engineUnit(swarm)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	if exec.CommandContext(ctx, "systemctl", "--user", "is-active", "--quiet", unit).Run() == nil {
		return nil // still there
	}
	args := []string{"--user", "--quiet", "--collect", "--unit=" + unit, "-p", "Nice=10", "-p", "MemoryMax=60%", "--setenv=CLAWD_OFFICE_URL=" + base}
	if machine != "" {
		args = append(args, "--setenv=CLAWD_OFFICE_MACHINE="+machine)
	}
	for _, v := range []string{"XDG_CONFIG_HOME", "XDG_CACHE_HOME", "CLAWD_OFFICE_CLAUDE", "CLAWD_OFFICE_CODEX", "CLAWD_OFFICE_OPENCODE"} {
		if x := os.Getenv(v); x != "" {
			args = append(args, "--setenv="+v+"="+x)
		}
	}
	out, err := exec.CommandContext(ctx, "systemd-run", append(args, "--", self, "essaim-moteur", swarm)...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%w %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

const (
	turnTime  = 30 * time.Minute
	leaveTime = 5 * time.Minute // at the end, for the files of the other machines
	clerkTime = 2 * time.Minute // a vote waits for it
	needFree  = 800             // MB of memory to leave available

	// A member that starts has not taken its memory yet: count it.
	seatMem    = 250 // MB
	seatGrowth = 10 * time.Second
)

type engine struct {
	c           *officeClient
	self, swarm string
	claude, dir string
	home        string
	model       string
	rights      string
	seats       string // transcripts of the members that are not Claude
	running     map[string]context.CancelFunc
	ended       chan office.Ended
	share       *atomic.Pointer[sharer] // nil: the folder is only here
	news        chan int64              // changes of the folder, for the sharing behind
}

// runEngine runs the turns of a swarm until it is closed or paused. It
// decides nothing: the office says whose turn it is.
func runEngine(ctx context.Context, swarm string) error {
	if !swarmName.MatchString(swarm) {
		return errors.New("name refused")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	os.Setenv("PATH", filepath.Join(home, ".local", "bin")+":"+programs.Path(ctx, "claude", "codex", "opencode"))
	e := &engine{c: newOfficeClient(), swarm: swarm, home: home, seats: seatsDir(), dir: filepath.Join(home, "essaims", swarm), running: map[string]context.CancelFunc{}, ended: make(chan office.Ended, 32), share: &atomic.Pointer[sharer]{}, news: make(chan int64, 1)}
	e.c.base = os.Getenv("CLAWD_OFFICE_URL")
	e.claude = program("claude") // "": its members may all be others
	if e.self, err = os.Executable(); err != nil {
		return err
	}
	if err := os.MkdirAll(e.dir, 0o755); err != nil {
		return err
	}
	if err := os.MkdirAll(e.seats, 0o700); err != nil {
		return err
	}
	if err := sweep(e.seats, time.Now()); err != nil {
		log.Print(err)
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	go e.shareBehind(ctx)
	var ended []office.Ended // not told yet
	var faults []string
	leaving := time.Time{}         // all has ended here: since when it waits for the other machines
	given := false                 // and its files are at the office
	rest := map[string]time.Time{} // usage limits reached: those who depend on one wait until then
	keys := map[string]string{}    // of the turns in progress
	var starts []time.Time         // the latest ones
	for {
		if x := e.share.Load(); x != nil {
			faults = append(faults, x.faults()...)
		}
		ask := office.EngineAsk{Ended: ended, Dir: e.dir, Machine: os.Getenv("CLAWD_OFFICE_MACHINE"), Final: given && len(e.running) == 0, Faults: faults}
		for sid := range e.running {
			ask.Running = append(ask.Running, sid)
		}
		ask.Rest, ask.Why = resting(rest, time.Now())
		starts = slices.DeleteFunc(starts, func(t time.Time) bool { return time.Since(t) > seatGrowth })
		switch free := memFree(); {
		case !roomFor(free, len(starts)):
			ask.Why = "not enough free memory on the machine: it will go on by itself"
		default:
			ask.Free = 1 // one at a time: the next look at the memory counts it
		}
		re, err := e.ask(ctx, &ask)
		if err == nil {
			ended, faults = nil, nil
			e.model, e.rights = re.Model, re.Rights
			for _, sid := range re.Drop {
				if stop := e.running[sid]; stop != nil {
					stop()
				}
			}
			if err := e.sharing(&re); err != nil {
				log.Print(err)
				faults = append(faults, "the folder cannot be shared: "+err.Error())
			}
			x := e.share.Load()
			if re.Stop {
				if x == nil {
					return nil // the turns die with us
				}
				for _, stop := range e.running {
					stop()
				}
			}
			if over := re.Closed || re.Paused || re.Stop; !over || len(e.running) > 0 {
				leaving, given = time.Time{}, false
			} else if x == nil {
				return nil
			} else {
				// The files of all have to be everywhere before the engines go.
				if leaving.IsZero() {
					leaving = time.Now()
				}
				last := re.Settled && given
				err := e.syncNow(x)
				if err != nil {
					log.Print(err)
				}
				given = err == nil
				if last && given || time.Since(leaving) > leaveTime {
					return nil
				}
			}
			for _, t := range re.Turns {
				keys[t.SID] = office.RestKey(t.Provider, t.Model)
				e.start(ctx, t)
				starts = append(starts, time.Now())
			}
		} else {
			log.Print(err) // the office restarts: go on
		}
		pause := 3 * time.Second
		if err == nil && len(re.Turns) > 0 && len(e.running) < re.AtOnce {
			pause = time.Second
		}
		select {
		case <-ctx.Done():
			return nil
		case x := <-e.ended:
			delete(e.running, x.SID)
			ended = append(ended, x)
			if x.Limit {
				if x.Until.Before(time.Now()) {
					x.Until = time.Now().Add(15 * time.Minute)
				}
				rest[keys[x.SID]] = x.Until
			}
		case <-time.After(pause):
		}
	}
}

// sharing starts to share the folder when the office asks for it.
func (e *engine) sharing(re *office.EngineReply) error {
	if re.Share == "" {
		return nil
	}
	if e.share.Load() == nil {
		x, err := newSharer(e.c.base, e.c.token, e.swarm, re.Share, e.c.machine, e.dir, e.seats)
		if err != nil {
			return err
		}
		e.share.Store(x)
	}
	select {
	case <-e.news: // the last one counts
	default:
	}
	e.news <- re.Rev
	return nil
}

// shareBehind follows the changes while the members work. The engine keeps
// giving signs of life meanwhile.
func (e *engine) shareBehind(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case rev := <-e.news:
			c, cancel := context.WithTimeout(ctx, shareTime)
			if err := e.share.Load().sync(c, rev, false); err != nil && ctx.Err() == nil {
				log.Printf("sharing: %v", err)
			}
			cancel()
		}
	}
}

func (e *engine) syncNow(x *sharer) error {
	ctx, cancel := context.WithTimeout(context.Background(), shareTime)
	defer cancel()
	return x.sync(ctx, 0, true)
}

func (e *engine) ask(ctx context.Context, q *office.EngineAsk) (re office.EngineReply, err error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	b, _ := json.Marshal(q)
	code, out, err := e.c.do(ctx, "POST", e.c.base, "/office/moteur/"+e.swarm, b)
	if err != nil {
		return re, err
	}
	if code != 200 {
		return re, fmt.Errorf("%d %s", code, out)
	}
	return re, json.Unmarshal(out, &re)
}

func (e *engine) start(ctx context.Context, t office.Turn) {
	limit := turnTime
	if t.Clerk {
		limit = clerkTime
	}
	ctx, cancel := context.WithTimeout(ctx, limit)
	e.running[t.SID] = cancel
	go func() {
		defer cancel()
		x := office.Ended{}
		if s := e.share.Load(); s == nil || t.Clerk {
			x = e.turn(ctx, t)
		} else {
			if err := e.syncNow(s); err != nil { // the turn may still be useful
				log.Print(err)
			}
			x = e.turn(ctx, t)
			// Before the office knows that it ended, the others have its work.
			if err := e.syncNow(s); err != nil {
				log.Print(err)
			}
		}
		x.SID = t.SID
		if x.Error != "" {
			log.Printf("%s: %s", t.Name, x.Error)
		}
		e.ended <- x
	}()
}

// turn runs one member once, with the same rights for all.
func (e *engine) turn(ctx context.Context, t office.Turn) (x office.Ended) {
	env := map[string]string{"CLAWD_OFFICE_SID": t.SID, "CLAWD_OFFICE_URL": e.c.base, "CLAWD_OFFICE_MACHINE": e.c.machine}
	for _, v := range []string{"XDG_CONFIG_HOME", "XDG_CACHE_HOME"} {
		if s := os.Getenv(v); s != "" {
			env[v] = s
		}
	}
	if t.Clerk {
		return e.clerk(ctx, t)
	}
	if t.Schema != "" {
		return e.judge(ctx, t)
	}
	switch t.Provider {
	case "codex":
		return e.codex(ctx, t, env)
	case "opencode":
		return e.opencode(ctx, t, env)
	}
	mcp, _ := json.Marshal(map[string]any{"mcpServers": map[string]any{"clawd-office": map[string]any{"command": e.self, "args": []string{"mcp"}, "env": env}}})
	args := []string{"-p", "--output-format", "stream-json", "--verbose", "--model", e.modelOf(t), "--append-system-prompt", t.Rules,
		"--strict-mcp-config", "--mcp-config", string(mcp), "--setting-sources", "project",
		"--settings", memberSettings(e.self)}
	if e.rights == "auto" {
		args = append(args, "--permission-mode", "auto", "--allowedTools", "mcp__clawd-office,WebSearch,WebFetch")
	} else { // files of its folder and the web, no commands
		args = append(args, "--permission-mode", "acceptEdits", "--tools", "Read,Write,Edit,Glob,Grep,WebSearch,WebFetch", "--allowedTools", "mcp__clawd-office,WebSearch,WebFetch")
	}
	return e.claudeRun(ctx, t, args)
}

// memberSettings: the user wants to see how the members reason (only
// stream-json gets the summaries), and after each tool a member learns that a
// vote is open, so that it votes in the middle of a long task.
func memberSettings(self string) string {
	b, _ := json.Marshal(map[string]any{"showThinkingSummaries": true, "hooks": map[string]any{"PostToolUse": []any{map[string]any{
		"hooks": []any{map[string]any{"type": "command", "command": "'" + strings.ReplaceAll(self, "'", `'\''`) + "' hook vote", "timeout": 5}}}}}})
	return string(b)
}

// clerk runs who votes for the absent (internal/office/proxy.go): it has no
// tool at all, whatever it runs on, and its answer is all that counts.
func (e *engine) clerk(ctx context.Context, t office.Turn) office.Ended {
	c := *e
	c.rights = noRights
	switch t.Provider {
	case "codex":
		return c.codex(ctx, t, nil)
	case "opencode":
		return c.opencode(ctx, t, nil)
	}
	return e.claudeRun(ctx, t, []string{"-p", "--output-format", "stream-json", "--verbose", "--model", e.modelOf(t), "--append-system-prompt", t.Rules,
		"--strict-mcp-config", "--setting-sources", "project", "--tools", "", "--no-session-persistence", "--json-schema", t.Schema})
}

// judge runs the judge: it can read the shared folder and nothing else, and
// has no tool to reach the members.
func (e *engine) judge(ctx context.Context, t office.Turn) office.Ended {
	return e.claudeRun(ctx, t, []string{"-p", "--output-format", "stream-json", "--verbose", "--model", e.model, "--append-system-prompt", t.Rules,
		"--strict-mcp-config", "--setting-sources", "project", "--tools", "Read,Glob,Grep", "--json-schema", t.Schema})
}

func (e *engine) claudeRun(ctx context.Context, t office.Turn, args []string) office.Ended {
	if e.claude == "" {
		return office.Ended{SID: t.SID, Error: "Claude Code is not installed on this machine"}
	}
	if old, _ := filepath.Glob(filepath.Join(e.home, ".claude", "projects", "*", t.SID+".jsonl")); len(old) > 0 {
		args = append(args, "--resume", t.SID)
	} else {
		args = append(args, "--session-id", t.SID)
	}
	cmd := exec.CommandContext(ctx, e.claude, args...)
	cmd.Dir, cmd.Stdin = e.dir, strings.NewReader(t.Prompt)
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.WaitDelay = 10 * time.Second
	var out, errs bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errs
	err := cmd.Run()
	return readTurn(out.Bytes(), errs.String(), err)
}

func readTurn(out []byte, errs string, err error) (x office.Ended) {
	var res struct {
		Error  bool            `json:"is_error"`
		Result string          `json:"result"`
		Cost   float64         `json:"total_cost_usd"`
		Output json.RawMessage `json:"structured_output"` // the judge
	}
	out = bytes.TrimSpace(out) // one JSON object per line, the result last
	bad := json.Unmarshal(out[bytes.LastIndexByte(out, '\n')+1:], &res) != nil
	x.Cost, x.Result = res.Cost, string(res.Output)
	switch {
	case res.Error || err != nil && res.Result != "":
		x.Error = res.Result
	case err != nil || bad:
		x.Error = strings.TrimSpace(errs)
	}
	if x.Error == "" && (err != nil || bad || res.Error) {
		x.Error = "claude stopped without an answer"
	}
	x.Limit = usageLimit(x.Error)
	return x
}

// roomFor: one more member fits, once those that just started have grown.
func roomFor(free, starting int) bool { return free-starting*seatMem >= needFree+seatMem }

// memFree is the memory available, in MB.
func memFree() int {
	b, _ := os.ReadFile("/proc/meminfo")
	for _, l := range strings.Split(string(b), "\n") {
		if f := strings.Fields(l); len(f) > 1 && f[0] == "MemAvailable:" {
			n, _ := strconv.Atoi(f[1])
			return n / 1024
		}
	}
	return 1 << 20 // not Linux: no idea
}
