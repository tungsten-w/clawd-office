package main

import (
	"flag"
	"fmt"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

// runToken creates (or shows) the shared talk token, or sets it with --set
// to copy the same token to another machine.
func runToken(args []string) error {
	fs := flag.NewFlagSet("talk-token", flag.ExitOnError)
	path := fs.String("file", talk.DefaultTokenPath(), "token file")
	set := fs.String("set", "", "use this token (the one printed on the web server machine) instead of a new one")
	fs.Parse(args)
	var tok string
	var err error
	if *set != "" {
		tok, err = talk.SetToken(*path, *set)
	} else {
		tok, err = talk.NewToken(*path)
	}
	if err != nil {
		return err
	}
	fmt.Println(tok)
	fmt.Printf("\n→ %s (lu à chaque requête, pas besoin de redémarrer)\n", *path)
	fmt.Println("  Même jeton sur chaque machine :  clawd-office talk-token --set " + tok)
	fmt.Println("  Puis colle-le dans la page web quand elle le demande (bouton « parler » d'un Claude).")
	return nil
}
