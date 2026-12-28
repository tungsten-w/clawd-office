package sprites

import (
	"encoding/json"
	"strings"
	"sync"
)

// goChibi is one model of OpenCode Go, drawn on the body of the Codex robot.
// data/go/chibis.json also holds its face and accessories, which only the
// browser draws (robotDeco in pixels.js).
type goChibi struct {
	ID    string `json:"id"`
	Shell string `json:"shell"`
	Rim   string `json:"rim"`
	Feet  string `json:"feet"`
	Visor string `json:"visor"`
	Led   string `json:"led"`
}

// GoChibis is the JSON description of the characters.
func GoChibis() []byte {
	b, err := dataFS.ReadFile("data/go/chibis.json")
	if err != nil {
		panic(err) // embedded
	}
	return b
}

var goChibis = sync.OnceValue(func() map[string]goChibi {
	var doc struct {
		Chibis []goChibi `json:"chibis"`
	}
	if err := json.Unmarshal(GoChibis(), &doc); err != nil {
		panic(err) // embedded data is validated by tests
	}
	out := map[string]goChibi{}
	for _, c := range doc.Chibis {
		out[c.ID] = c
	}
	return out
})

// GoChibi returns the character of a model ("opencode-go/kimi-k3",
// "hy4-flash-free"), or "" when it has none.
func GoChibi(model string) string {
	id := strings.ToLower(model[strings.LastIndexByte(model, '/')+1:])
	id = strings.TrimSuffix(strings.TrimSuffix(id, ":free"), "-free")
	for _, id := range []string{id, id + "-contributor", id + "-free", id + "-contributor-free"} {
		if _, ok := goChibis()[id]; ok {
			return id
		}
	}
	return ""
}

// redrawAs returns the function that redraws a sticker as a character.
func redrawAs(variant string) func(rawAnim) rawAnim {
	if redraw := variants[variant]; redraw != nil {
		return redraw
	}
	c, ok := goChibis()[variant]
	if !ok {
		return nil
	}
	hex := func(s string) string { return strings.TrimPrefix(s, "#") }
	return func(r rawAnim) rawAnim {
		return robot(r, hex(c.Shell), hex(c.Visor), hex(c.Led), hex(c.Rim), hex(c.Feet))
	}
}

var goAnims sync.Map

// goAnim decodes the animation "<model>/<state>" the first time it is shown:
// all of them together would take tens of megabytes.
func goAnim(name string) *Anim {
	if a, ok := goAnims.Load(name); ok {
		return a.(*Anim)
	}
	variant, state, _ := strings.Cut(name, "/")
	if _, ok := goChibis()[variant]; !ok {
		return nil
	}
	b, err := dataFS.ReadFile("data/" + state + ".json")
	if err != nil {
		return nil
	}
	var r rawAnim
	if json.Unmarshal(b, &r) != nil {
		return nil
	}
	a, err := decode(redrawAs(variant)(r))
	if err != nil {
		return nil
	}
	goAnims.Store(name, a)
	return a
}
