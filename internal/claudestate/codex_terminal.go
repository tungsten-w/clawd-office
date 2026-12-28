package claudestate

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// A shared Codex app-server may retain both a rollout and its writer lock
// after /exit. Match the TUI to the terminal process, not that server.
// Shell snapshot *names* include the thread UUID and attach time (Unix ns),
// including on resume. Never open the shell scripts: they may hold secrets.
type codexTerminal struct {
	pid     int
	start   string
	started time.Time
}

func terminalStarts(proc string, pids []int) []codexTerminal {
	raw, err := os.ReadFile(filepath.Join(proc, "stat"))
	if err != nil {
		return nil
	}
	_, tail, ok := strings.Cut(string(raw), "\nbtime ")
	if !ok {
		return nil
	}
	sec, _, _ := strings.Cut(tail, "\n")
	boot, err := strconv.ParseInt(sec, 10, 64)
	if err != nil {
		return nil
	}
	var result []codexTerminal
	for _, pid := range pids {
		stat, err := os.ReadFile(filepath.Join(proc, strconv.Itoa(pid), "stat"))
		if err != nil {
			continue
		}
		s := string(stat)
		fields := strings.Fields(s[strings.LastIndexByte(s, ')')+1:])
		// State, tty_nr and starttime are fields 3, 7 and 22 in /proc/PID/stat.
		if len(fields) < 20 || fields[0] == "Z" || fields[0] == "X" || fields[4] == "0" {
			continue
		}
		ticks, err := strconv.ParseInt(fields[19], 10, 64)
		if err != nil {
			continue
		}
		// Linux USER_HZ on the supported amd64 and arm64 targets is 100.
		result = append(result, codexTerminal{pid, fields[19], time.Unix(boot, ticks*int64(10*time.Millisecond))})
	}
	return result
}

func codexTerminals(o Options, pids []int, sessions []Session) []Session {
	latest := map[string]time.Time{}
	for _, s := range sessions {
		if s.codexTUI {
			latest[strings.TrimPrefix(s.SessionID, "codex-")] = s.attached
		}
	}
	if len(latest) == 0 {
		return sessions
	}
	clients := terminalStarts(o.ProcDir, pids)
	snapshots, _ := os.ReadDir(filepath.Join(o.CodexDir, "shell_snapshots"))
	for _, entry := range snapshots {
		if !entry.Type().IsRegular() {
			continue
		}
		name, ok := strings.CutSuffix(entry.Name(), ".sh")
		id, ns, found := strings.Cut(name, ".")
		if !ok || !found || len(id) != 36 {
			continue
		}
		n, err := strconv.ParseInt(ns, 10, 64)
		if err == nil && time.Unix(0, n).After(latest[id]) {
			latest[id] = time.Unix(0, n)
		}
	}
	// Account selection and resume can delay the first snapshot by minutes. Assign only
	// its first snapshot, so a nearby closed session cannot take its place.
	owner := map[string]codexTerminal{}
	first := map[int]time.Time{}
	for id, at := range latest {
		var match codexTerminal
		for _, c := range clients {
			dt := at.Sub(c.started)
			if dt >= 0 && dt < 5*time.Minute && c.started.After(match.started) {
				match = c
			}
		}
		owner[id] = match
		if t := first[match.pid]; t.IsZero() || at.Before(t) {
			first[match.pid] = at
		}
	}
	live := sessions[:0]
	for _, s := range sessions {
		if s.codexTUI {
			id := strings.TrimPrefix(s.SessionID, "codex-")
			c := owner[id]
			if c.pid == 0 || latest[id] != first[c.pid] || !alive(o.ProcDir, c.pid, c.start) {
				continue
			}
			// This match is for presence only. It must not enable tmux
			// input on an inferred terminal.
			s.appServerPID = s.PID
			s.PID = c.pid
		}
		live = append(live, s)
	}
	return live
}
