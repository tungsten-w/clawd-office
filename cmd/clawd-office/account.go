package main

import (
	"fmt"
	"os"
	"strings"

	"github.com/tungsten-w/clawd-office/internal/account"
	"github.com/tungsten-w/clawd-office/internal/config"
)

// runAccount is "clawd-office account list" and "account use <profile|id>".
// It says neither tokens, nor e-mails, nor full account ids: its output ends
// up in the journal. On failure the last word is an account.Reason.
func runAccount(args []string) error {
	st, err := account.Default()
	if err != nil {
		return err
	}
	switch {
	case len(args) == 1 && args[0] == "list":
		names := map[string]string{}
		if c, err := config.Load(config.DefaultPath()); err == nil {
			names = c.Accounts
		} else {
			fmt.Fprintln(os.Stderr, "clawd-office: agents.toml:", err)
		}
		for _, a := range st.List() {
			mark, state := " ", "ready"
			if a.Active {
				mark, state = "*", "in use"
			}
			if !a.Ready {
				state = "login needed"
				if a.Profile != "" {
					state += ": CLAUDE_CONFIG_DIR=~/.ccs/instances/" + a.Profile + " claude auth login"
				}
			}
			fmt.Printf("%s %-14s %-12s %-8s  %s\n", mark, accountName(names, a), dash(a.Profile), dash(a.ID), state)
		}
		return nil
	case len(args) == 2 && args[0] == "use":
		a, moved, err := st.Use(args[1])
		if err != nil {
			return err
		}
		if !moved {
			fmt.Println("already", a.Ref())
			return nil
		}
		fmt.Println("now", a.Ref())
		return nil
	}
	fmt.Fprintln(os.Stderr, strings.TrimSpace(`
clawd-office account list              the Claude accounts of this machine
clawd-office account use <profile|id>  make ~/.claude use that one, without a new login`))
	return account.Usage
}

func accountName(names map[string]string, a account.Account) string {
	for _, k := range []string{a.Profile, a.ID} {
		if n := names[k]; k != "" && n != "" {
			return n
		}
	}
	return dash(a.Ref())
}
