package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// runInstallMCP connects the agents of this machine: the MCP server for
// Claude Code, Codex and Antigravity (Gemini), and the hook that fills the board.
func runInstallMCP(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("install-mcp", flag.ExitOnError)
	remove := fs.Bool("remove", false, "undo")
	allow := fs.Bool("allow", false, "let Claude Code use these tools without asking")
	fs.Parse(args)
	self, err := os.Executable()
	if err != nil {
		return err
	}
	dir := os.Getenv("CLAUDE_CONFIG_DIR")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return err
		}
		dir = filepath.Join(home, ".claude")
	}
	done := 0
	for _, c := range [][]string{{"claude", "mcp", "add", "-s", "user", "clawd-office", "--", self, "mcp"}, {"codex", "mcp", "add", "clawd-office", "--", self, "mcp"}, {"agy", "mcp", "add", "clawd-office", "--", self, "mcp"}} {
		if _, err := exec.LookPath(c[0]); err != nil {
			continue
		}
		rm := []string{"mcp", "remove", "clawd-office"}
		if c[0] == "claude" {
			rm = []string{"mcp", "remove", "-s", "user", "clawd-office"}
		}
		exec.CommandContext(ctx, c[0], rm...).Run() // an older one
		if !*remove {
			if out, err := exec.CommandContext(ctx, c[0], c[1:]...).CombinedOutput(); err != nil {
				return fmt.Errorf("%s: %w\n%s", strings.Join(c[:3], " "), err, out)
			}
		}
		done++
		fmt.Println("→", c[0])
	}
	if done == 0 {
		return errors.New("neither claude, codex nor agy on this machine")
	}
	path := filepath.Join(dir, "settings.json")
	old, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	b, err := editSettings(old, self, *remove, *allow)
	if err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	if string(b) != string(old) {
		if real, err := filepath.EvalSymlinks(path); err == nil {
			path = real
		}
		if len(old) > 0 {
			if err := os.WriteFile(path+".avant-clawd-office", old, 0o600); err != nil {
				return err
			}
		}
		if err := os.WriteFile(path+".tmp", b, 0o600); err != nil {
			return err
		}
		if err := os.Rename(path+".tmp", path); err != nil {
			return err
		}
	}
	fmt.Println("→", path)
	fmt.Println("It applies to the sessions opened from now on.")
	return nil
}

const allowRule = "mcp__clawd-office"

// editSettings adds or removes our hook (and our permission), and leaves
// everything else as it is.
func editSettings(old []byte, self string, remove, allow bool) ([]byte, error) {
	set := map[string]any{}
	if len(strings.TrimSpace(string(old))) > 0 {
		if err := json.Unmarshal(old, &set); err != nil {
			return nil, err
		}
	}
	child := func(m map[string]any, k string) (map[string]any, error) {
		v, ok := m[k].(map[string]any)
		if !ok && m[k] != nil {
			return nil, fmt.Errorf("%q does not have the expected shape", k)
		}
		if v == nil {
			v = map[string]any{}
		}
		return v, nil
	}
	put := func(m map[string]any, k string, v any, empty bool) {
		if empty {
			delete(m, k)
		} else {
			m[k] = v
		}
	}
	hooks, err := child(set, "hooks")
	if err != nil {
		return nil, err
	}
	const event = "UserPromptSubmit"
	list, ok := hooks[event].([]any)
	if !ok && hooks[event] != nil {
		return nil, fmt.Errorf("%q does not have the expected shape", event)
	}
	kept := []any{}
	for _, e := range list {
		if b, _ := json.Marshal(e); !strings.Contains(string(b), "clawd-office") || !strings.Contains(string(b), " hook") {
			kept = append(kept, e)
		}
	}
	if !remove {
		cmd := "'" + strings.ReplaceAll(self, "'", `'\''`) + "' hook"
		kept = append(kept, map[string]any{"hooks": []any{map[string]any{"type": "command", "command": cmd, "timeout": 5}}})
	}
	put(hooks, event, kept, len(kept) == 0)
	put(set, "hooks", hooks, len(hooks) == 0)

	perms, err := child(set, "permissions")
	if err != nil {
		return nil, err
	}
	rules, ok := perms["allow"].([]any)
	if !ok && perms["allow"] != nil {
		return nil, errors.New(`"permissions.allow" does not have the expected shape`)
	}
	keptRules := []any{}
	for _, r := range rules {
		if r != allowRule || !remove && !allow {
			keptRules = append(keptRules, r)
		}
	}
	if allow && !remove {
		keptRules = append(keptRules, allowRule)
	}
	put(perms, "allow", keptRules, len(keptRules) == 0)
	put(set, "permissions", perms, len(perms) == 0)

	var b strings.Builder
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	err = enc.Encode(set)
	return []byte(b.String()), err
}
