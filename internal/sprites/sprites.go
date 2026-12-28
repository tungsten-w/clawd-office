// Package sprites holds the embedded Clawd animations and renders them as
// terminal pixel art with "▀" half blocks (two pixels per cell).
package sprites

import (
	"embed"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed data/*.json data/moments/*.json data/deepseek/parts.json data/go/chibis.json
var dataFS embed.FS

// DataFS exposes the raw embedded animation files (data/<state>.json),
// served to the web office.
func DataFS() embed.FS { return dataFS }

// RGB is an opaque colour.
type RGB struct{ R, G, B uint8 }

// Anim is one decoded animation. Pixels are nil where transparent.
type Anim struct {
	Name   string
	W, H   int
	Delays []time.Duration
	Frames [][]*RGB
	total  time.Duration
}

type rawAnim struct {
	Name    string   `json:"name"`
	W       int      `json:"w"`
	H       int      `json:"h"`
	Scale   int      `json:"scale,omitempty"` // drawn pixels per source pixel, 1 when absent
	Palette []string `json:"palette"`
	Delays  []int    `json:"delays"`
	Frames  []string `json:"frames"`
}

const paletteChars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"

var (
	loadOnce sync.Once
	anims    map[string]*Anim
	loadErr  error
)

// Get returns the named animation, falling back to "idle".
func Get(name string) *Anim {
	loadOnce.Do(func() { anims, loadErr = loadAll() })
	if loadErr != nil {
		panic(loadErr) // embedded data is validated by tests
	}
	if a, ok := anims[name]; ok {
		return a
	}
	if a := goAnim(name); a != nil {
		return a
	}
	return anims["idle"]
}

// Names lists the embedded animations.
func Names() []string {
	Get("idle")
	var out []string
	for n := range anims {
		out = append(out, n)
	}
	return out
}

func loadAll() (map[string]*Anim, error) {
	entries, err := dataFS.ReadDir("data")
	if err != nil {
		return nil, err
	}
	out := map[string]*Anim{}
	for _, e := range entries {
		if e.IsDir() { // data/moments: only served to the web office
			continue
		}
		b, err := dataFS.ReadFile("data/" + e.Name())
		if err != nil {
			return nil, err
		}
		var r rawAnim
		if err := json.Unmarshal(b, &r); err != nil {
			return nil, fmt.Errorf("%s: %w", e.Name(), err)
		}
		a, err := decode(r)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", e.Name(), err)
		}
		out[a.Name] = a
		for name, redraw := range variants {
			variant, err := decode(redraw(r))
			if err != nil {
				return nil, err
			}
			out[name+"/"+a.Name] = variant
		}
	}
	return out, nil
}

func decode(r rawAnim) (*Anim, error) {
	pal := make([]RGB, len(r.Palette))
	for i, h := range r.Palette {
		v, err := strconv.ParseUint(h, 16, 32)
		if err != nil {
			return nil, err
		}
		pal[i] = RGB{uint8(v >> 16), uint8(v >> 8), uint8(v)}
	}
	if len(r.Delays) != len(r.Frames) || len(r.Frames) == 0 {
		return nil, fmt.Errorf("frames/delays mismatch")
	}
	a := &Anim{Name: r.Name, W: r.W, H: r.H}
	for i, f := range r.Frames {
		if len(f) != r.W*r.H {
			return nil, fmt.Errorf("frame %d: %d px, want %d", i, len(f), r.W*r.H)
		}
		px := make([]*RGB, len(f))
		for j := 0; j < len(f); j++ {
			if f[j] == '.' {
				continue
			}
			k := strings.IndexByte(paletteChars, f[j])
			if k < 0 || k >= len(pal) {
				return nil, fmt.Errorf("frame %d: bad pixel %q", i, f[j])
			}
			px[j] = &pal[k]
		}
		a.Frames = append(a.Frames, px)
		d := time.Duration(r.Delays[i]) * time.Millisecond
		if d < 20*time.Millisecond {
			d = 100 * time.Millisecond
		}
		a.Delays = append(a.Delays, d)
		a.total += d
	}
	return a, nil
}

// FrameAt returns the frame index shown after elapsed time.
func (a *Anim) FrameAt(elapsed time.Duration) int {
	if a.total <= 0 {
		return 0
	}
	t := elapsed % a.total
	for i, d := range a.Delays {
		if t < d {
			return i
		}
		t -= d
	}
	return len(a.Frames) - 1
}

// Profile selects how colours are written.
type Profile int

const (
	TrueColor Profile = iota
	ANSI256
)

func (p Profile) fg(c RGB) string {
	if p == ANSI256 {
		return "38;5;" + strconv.Itoa(to256(c))
	}
	return fmt.Sprintf("38;2;%d;%d;%d", c.R, c.G, c.B)
}

func (p Profile) bg(c RGB) string {
	if p == ANSI256 {
		return "48;5;" + strconv.Itoa(to256(c))
	}
	return fmt.Sprintf("48;2;%d;%d;%d", c.R, c.G, c.B)
}

// to256 maps a colour to the xterm 256-colour cube or grey ramp.
func to256(c RGB) int {
	q := func(v uint8) int {
		if v < 48 {
			return 0
		}
		if v < 115 {
			return 1
		}
		return int(v-35) / 40
	}
	r, g, b := q(c.R), q(c.G), q(c.B)
	cube := 16 + 36*r + 6*g + b
	levels := []int{0, 95, 135, 175, 215, 255}
	cr, cg, cb := levels[r], levels[g], levels[b]
	avg := (int(c.R) + int(c.G) + int(c.B)) / 3
	grey := 232 + (avg-8)/10
	if avg < 8 {
		grey = 232
	} else if grey > 255 {
		grey = 255
	}
	gv := 8 + 10*(grey-232)
	dist := func(x, y, z int) int {
		dx, dy, dz := int(c.R)-x, int(c.G)-y, int(c.B)-z
		return dx*dx + dy*dy + dz*dz
	}
	if dist(gv, gv, gv) < dist(cr, cg, cb) {
		return grey
	}
	return cube
}

// Render draws frame i as H/2 lines of W cells, compositing transparent
// pixels over bg. Each line ends with a colour reset.
func (a *Anim) Render(i int, bg RGB, p Profile) []string {
	px := a.Frames[i%len(a.Frames)]
	lines := make([]string, 0, (a.H+1)/2)
	for y := 0; y < a.H; y += 2 {
		var sb strings.Builder
		last := ""
		for x := 0; x < a.W; x++ {
			top := px[y*a.W+x]
			var bot *RGB
			if y+1 < a.H {
				bot = px[(y+1)*a.W+x]
			}
			var code, ch string
			switch {
			case top == nil && bot == nil:
				code, ch = p.bg(bg), " "
			case bot == nil:
				code, ch = p.fg(*top)+";"+p.bg(bg), "▀"
			case top == nil:
				code, ch = p.fg(*bot)+";"+p.bg(bg), "▄"
			default:
				code, ch = p.fg(*top)+";"+p.bg(*bot), "▀"
			}
			if code != last {
				sb.WriteString("\x1b[" + code + "m")
				last = code
			}
			sb.WriteString(ch)
		}
		sb.WriteString("\x1b[0m")
		lines = append(lines, sb.String())
	}
	return lines
}
