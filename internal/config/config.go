// Package config loads ~/.config/clawd-office/agents.toml, which gives each
// machine or project folder a display name, a role and a service.
package config

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/BurntSushi/toml"
)

// Label is what is shown under a Clawd head.
type Label struct {
	Name    string `toml:"name" json:"name"`
	Role    string `toml:"role" json:"role"`
	Service string `toml:"service" json:"service"`
	// Boss: this session sits in the boss office (glass walls) on the web view.
	Boss bool `toml:"boss" json:"boss,omitempty"`
	// Talk: the command to reach a permanent session, typed on its own machine
	// (e.g. "tmux attach -t chef"). Set only for always-on agents.
	Talk string `toml:"talk" json:"talk,omitempty"`
	// Tie: colour of a necktie drawn on this Clawd (e.g. "#785F8C"). The boss
	// keeps his red tie unless this is set.
	Tie string `toml:"tie" json:"tie,omitempty"`
}

// Project labels the sessions whose working directory is Path or below it.
type Project struct {
	Label
	Path string `toml:"path"` // absolute, or "~/x" to match any home directory
	Host string `toml:"host"` // optional: only on this machine
	// Agent: optional, only sessions started with `claude --agent <Agent>`.
	// Such an entry beats any path-only entry; Path may then be empty.
	Agent string `toml:"agent"`
}

// Config is the whole file.
type Config struct {
	Fallback map[string]string `toml:"netbird_fallback"`
	Port     int               `toml:"port"`
	Office   string            `toml:"office"`   // web server where the agents meet, "http://ip:port"; found alone if empty
	Peers    []string          `toml:"peers"`    // extra ip:port targets outside NetBird discovery
	Machines map[string]Label  `toml:"machines"` // keyed by NetBird short name
	Projects []Project         `toml:"projects"`
	// Accounts names the Claude accounts, keyed by profile (~/.ccs/instances/<key>)
	// or by the short id "clawd-office account list" gives.
	Accounts map[string]string `toml:"accounts"`
}

// DefaultPath is ~/.config/clawd-office/agents.toml (honours XDG_CONFIG_HOME).
func DefaultPath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(dir, "clawd-office", "agents.toml")
}

// Load reads path. A missing file yields an empty config.
func Load(path string) (*Config, error) {
	c := &Config{Machines: map[string]Label{}}
	if path == "" {
		return c, nil
	}
	_, err := toml.DecodeFile(path, c)
	if errors.Is(err, os.ErrNotExist) {
		return c, nil
	}
	if err != nil {
		return nil, err
	}
	if c.Machines == nil {
		c.Machines = map[string]Label{}
	}
	return c, nil
}

// Machine returns the label for a machine (empty fields if unknown).
func (c *Config) Machine(host string) Label { return c.Machines[host] }

// Agent resolves the label of a session: the deepest matching project wins,
// then machine defaults, then the session's own name and project folder.
func (c *Config) Agent(host, cwd, sessionName, project string) Label {
	return c.AgentTyped(host, cwd, sessionName, project, "")
}

// AgentTyped is Agent for a session started with `claude --agent <agentType>`
// (empty for a plain session): entries with a matching `agent` win.
func (c *Config) AgentTyped(host, cwd, sessionName, project, agentType string) Label {
	var best *Project
	bestLen := -1
	for i := range c.Projects {
		p := &c.Projects[i]
		if p.Host != "" && p.Host != host {
			continue
		}
		bonus := 0
		if p.Agent != "" {
			if p.Agent != agentType {
				continue
			}
			bonus = 1 << 20
		}
		n, ok := 0, p.Path == "" && p.Agent != ""
		if p.Path != "" {
			n, ok = matchPath(p.Path, cwd)
		}
		if ok && n+bonus > bestLen {
			best, bestLen = p, n+bonus
		}
	}
	m := c.Machines[host]
	l := Label{Name: sessionName, Role: project, Service: m.Service}
	if best != nil {
		l.Name = first(best.Name, l.Name)
		l.Role = first(best.Role, l.Role)
		l.Service = first(best.Service, l.Service)
		l.Boss = best.Boss
		l.Talk = best.Talk
		l.Tie = best.Tie
	}
	return l
}

var homeRe = regexp.MustCompile(`^(/home/[^/]+|/root|/Users/[^/]+)`)

// matchPath reports whether cwd is pattern or below it, and how specific
// the match is.
func matchPath(pattern, cwd string) (int, bool) {
	pattern = strings.TrimRight(pattern, "/")
	if rest, ok := strings.CutPrefix(pattern, "~"); ok {
		home := homeRe.FindString(cwd)
		if home == "" {
			return 0, false
		}
		pattern = home + rest
	}
	if pattern == "" {
		return 0, false
	}
	if cwd == pattern || strings.HasPrefix(cwd, pattern+"/") {
		return len(pattern), true
	}
	return 0, false
}

func first(a, b string) string {
	if a != "" {
		return a
	}
	return b
}
