// Package programs finds the CLIs of the agents. A service has a short PATH,
// and each installer has its own folder: the sessions and the swarms have to
// look in the same places, or one says "not installed" when the other starts it.
package programs

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

type missing struct{ at time.Time }

var known sync.Map // home + name -> path, or missing

// dirs is where the installers put a program, in the home of the user.
func dirs(home, name string) []string {
	return []string{filepath.Join(home, ".local/bin"), filepath.Join(home, "."+name, "bin"), filepath.Join(home, ".claude/local"),
		filepath.Join(home, ".bun/bin"), filepath.Join(home, ".npm-global/bin"), filepath.Join(home, ".cargo/bin"),
		filepath.Join(home, ".volta/bin"), filepath.Join(home, ".local/share/pnpm"), filepath.Join(home, ".local/share/mise/shims"), filepath.Join(home, ".asdf/shims")}
}

// Find gives the full path of a program, "" if it is not installed: the
// folders of the installers, then our PATH, then what the shell of the user says.
func Find(ctx context.Context, name string) string {
	home, _ := os.UserHomeDir()
	key := home + "\x00" + name
	was, _ := known.Load(key)
	if p, ok := was.(string); ok && Is(p) {
		return p
	}
	found := ""
	for _, d := range dirs(home, name) {
		if p := filepath.Join(d, name); Is(p) {
			found = p
			break
		}
	}
	if found == "" {
		found, _ = exec.LookPath(name)
	}
	if found == "" {
		// A shell takes time: not at each question for what is not there.
		if m, ok := was.(missing); ok && time.Since(m.at) < 20*time.Second {
			return ""
		}
		if p := ask(ctx, 2*time.Second, "command -v "+name); filepath.IsAbs(p) && Is(p) {
			found = p
		} else if ctx.Err() == nil {
			known.Store(key, missing{time.Now()})
		}
	}
	if found != "" {
		known.Store(key, found)
	}
	return found
}

// Path is a PATH for a program found here: its own folder first, because an
// npm program needs the node next to it, then that of the shell of the user.
func Path(ctx context.Context, names ...string) string {
	var out []string
	add := func(l ...string) {
		for _, d := range l {
			if filepath.IsAbs(d) && !slices.Contains(out, d) {
				out = append(out, d)
			}
		}
	}
	for _, n := range names {
		if p := Find(ctx, n); p != "" {
			add(filepath.Dir(p))
		}
	}
	add(filepath.SplitList(os.Getenv("PATH"))...)
	add(filepath.SplitList(ask(ctx, 5*time.Second, "printenv PATH"))...)
	return strings.Join(out, ":")
}

// ask gives the last line of what a login shell answers: its start may print.
func ask(ctx context.Context, limit time.Duration, command string) string {
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	cmd := exec.CommandContext(ctx, Shell(), "-l", "-c", command)
	cmd.WaitDelay = time.Second
	out, _ := cmd.Output()
	ls := strings.Split(strings.TrimSpace(string(out)), "\n")
	return strings.TrimSpace(ls[len(ls)-1])
}

// Is: a file that can be run.
func Is(p string) bool {
	st, err := os.Stat(p)
	return err == nil && st.Mode().IsRegular() && st.Mode()&0o111 != 0
}

// Shell is that of the user.
func Shell() string {
	if sh := os.Getenv("SHELL"); sh != "" {
		return sh
	}
	return "/bin/sh"
}
