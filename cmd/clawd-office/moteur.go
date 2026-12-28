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
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/tungsten-w/clawd-office/internal/office"
)

var swarmName = regexp.MustCompile(`^[\p{L}\p{N}][\p{L}\p{N}._-]{0,39}$`)

// launchEngine starts the engine of a swarm outside our own service: its
// sandbox (read-only home) and its restarts must not reach the sessions.
func launchEngine(base, swarm string) error {
	if !swarmName.MatchString(swarm) {
		return errors.New("name refused")
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	unit := fmt.Sprintf("clawd-essaim-%x", swarm)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	if exec.CommandContext(ctx, "systemctl", "--user", "is-active", "--quiet", unit).Run() == nil {
		return nil // still there
	}
	args := []string{"--user", "--quiet", "--collect", "--unit=" + unit, "-p", "Nice=10", "-p", "MemoryMax=60%", "--setenv=CLAWD_OFFICE_URL=" + base}
	for _, v := range []string{"XDG_CONFIG_HOME", "XDG_CACHE_HOME", "CLAWD_OFFICE_CLAUDE"} {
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
	turnTime = 30 * time.Minute
	needFree = 1200 // MB of memory available to start one more
)

type engine struct {
	c           *officeClient
	self, swarm string
	claude, dir string
	home        string
	model       string
	rights      string
	running     map[string]context.CancelFunc
	ended       chan office.Ended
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
	os.Setenv("PATH", filepath.Join(home, ".local", "bin")+":"+os.Getenv("PATH"))
	e := &engine{c: newOfficeClient(), swarm: swarm, home: home, dir: filepath.Join(home, "essaims", swarm), running: map[string]context.CancelFunc{}, ended: make(chan office.Ended, 32)}
	e.c.base = os.Getenv("CLAWD_OFFICE_URL")
	if e.claude = os.Getenv("CLAWD_OFFICE_CLAUDE"); e.claude == "" {
		e.claude = "claude"
	}
	if e.claude, err = exec.LookPath(e.claude); err != nil {
		return err
	}
	if e.self, err = os.Executable(); err != nil {
		return err
	}
	if err := os.MkdirAll(e.dir, 0o755); err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	var ended []office.Ended // not told yet
	var rest time.Time       // usage limit reached: wait until then
	for {
		ask := office.EngineAsk{Ended: ended, Dir: e.dir}
		for sid := range e.running {
			ask.Running = append(ask.Running, sid)
		}
		wait := rest.Sub(time.Now())
		switch free := memFree(); {
		case wait > 0:
			ask.Why = "limite d'usage atteinte : reprise vers " + rest.Format("15:04")
		case free < needFree:
			ask.Why = "not enough free memory on the machine: it will go on by itself"
		default:
			ask.Free = 1 // one at a time: the next look at the memory counts it
		}
		re, err := e.ask(ctx, &ask)
		if err == nil {
			ended = nil
			e.model, e.rights = re.Model, re.Rights
			if re.Stop {
				return nil // the turns die with us
			}
			if (re.Closed || re.Paused) && len(e.running) == 0 {
				return nil
			}
			for _, t := range re.Turns {
				e.start(ctx, t)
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
				rest = time.Now().Add(15 * time.Minute)
			}
		case <-time.After(pause):
		}
	}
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
	ctx, cancel := context.WithTimeout(ctx, turnTime)
	e.running[t.SID] = cancel
	go func() {
		defer cancel()
		x := e.turn(ctx, t)
		x.SID = t.SID
		if x.Error != "" {
			log.Printf("%s: %s", t.Name, x.Error)
		}
		e.ended <- x
	}()
}

// turn runs one member once, with the same rights for all.
func (e *engine) turn(ctx context.Context, t office.Turn) (x office.Ended) {
	env := map[string]string{"CLAWD_OFFICE_SID": t.SID, "CLAWD_OFFICE_URL": e.c.base}
	for _, v := range []string{"XDG_CONFIG_HOME", "XDG_CACHE_HOME"} {
		if s := os.Getenv(v); s != "" {
			env[v] = s
		}
	}
	if t.Schema != "" {
		return e.judge(ctx, t)
	}
	mcp, _ := json.Marshal(map[string]any{"mcpServers": map[string]any{"clawd-office": map[string]any{"command": e.self, "args": []string{"mcp"}, "env": env}}})
	args := []string{"-p", "--output-format", "stream-json", "--verbose", "--model", e.model, "--append-system-prompt", t.Rules,
		"--strict-mcp-config", "--mcp-config", string(mcp), "--setting-sources", "project",
		"--settings", `{"showThinkingSummaries":true}`} // the user wants to see how they reason; only stream-json gets the summaries
	if e.rights == "auto" {
		args = append(args, "--permission-mode", "auto", "--allowedTools", "mcp__clawd-office,WebSearch,WebFetch")
	} else { // files of its folder and the web, no commands
		args = append(args, "--permission-mode", "acceptEdits", "--tools", "Read,Write,Edit,Glob,Grep,WebSearch,WebFetch", "--allowedTools", "mcp__clawd-office,WebSearch,WebFetch")
	}
	return e.claudeRun(ctx, t, args)
}

// judge runs the judge: it can read the shared folder and nothing else, and
// has no tool to reach the members.
func (e *engine) judge(ctx context.Context, t office.Turn) office.Ended {
	return e.claudeRun(ctx, t, []string{"-p", "--output-format", "stream-json", "--verbose", "--model", e.model, "--append-system-prompt", t.Rules,
		"--strict-mcp-config", "--setting-sources", "project", "--tools", "Read,Glob,Grep", "--json-schema", t.Schema})
}

func (e *engine) claudeRun(ctx context.Context, t office.Turn, args []string) office.Ended {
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
	l := strings.ToLower(x.Error)
	x.Limit = strings.Contains(l, "limit") && (strings.Contains(l, "usage") || strings.Contains(l, "hit your") || strings.Contains(l, "reached") || strings.Contains(l, "rate"))
	return x
}

// memFree is the memory available, in MB.
func memFree() int {
	b, _ := os.ReadFile("/proc/meminfo")
	for _, l := range strings.Split(string(b), "\n") {
		if f := strings.Fields(l); len(f) > 1 && f[0] == "MemAvailable:" {
			n, _ := strconv.Atoi(f[1])
			return n / 1024
		}
	}
	return needFree // not Linux: no idea
}
