package sprites

import (
	"encoding/json"
	"io/fs"
	"slices"
	"strings"
	"sync"
)

// Adapt the embedded stickers on their original grid. Preserve the props,
// expressions and timing (see data/NOTICE.md for attribution and licence).
func codex(r rawAnim) rawAnim {
	return robot(r, "4563e6", "151a3a", "62e6f5", "3148b8", "1f2f8f")
}

// opencode is the same robot as a grey terminal with green lights.
func opencode(r rawAnim) rawAnim {
	return robot(r, "aeb6bf", "14161b", "8dfc9b", "737d87", "3b414b")
}

// gemini is the terminal version of the round mascot of the web office
// (gemini.js): the same robot in its colours.
func gemini(r rawAnim) rawAnim {
	return robot(r, "ff4145", "ffffff", "237fe6", "27c477", "ffcf28")
}

func robot(r rawAnim, shell string, parts ...string) rawAnim {
	index := slices.Index(r.Palette, "d77757")
	if index < 0 || len(r.Palette)+4 > len(paletteChars) {
		return r
	}
	body := paletteChars[index]
	eye := byte(0)
	if i := slices.Index(r.Palette, "1a1a1a"); i >= 0 {
		eye = paletteChars[i]
	}
	extra := paletteChars[len(r.Palette):]
	r.Palette = slices.Clone(r.Palette)
	r.Palette[index] = shell
	r.Palette = append(r.Palette, parts...) // visor, light, rim, boots
	visor, led, rim, boot := extra[0], extra[1], extra[2], extra[3]
	r.Frames = slices.Clone(r.Frames)
	for k, frame := range r.Frames {
		// In ultrathink the entire character heats up through a gradient.
		// Follow that changing body index while keeping the flashing shell.
		if r.Name == "ultrathink" {
			for _, c := range []byte(frame) {
				if c >= 'l' && c <= 'z' || c >= 'A' && c <= 'K' {
					body = c
					break
				}
				if c == paletteChars[index] {
					body = c
					break
				}
			}
		}
		out := []byte(frame)
		// Eyes vary from dots to closed lids. Expand the visor only into
		// adjacent shell pixels, never into lettering or a foreground object.
		for i, c := range out {
			x, y := i%r.W, i/r.W
			if c != eye || x < 2 || x >= r.W-2 || y < 2 || y >= r.H-2 {
				continue
			}
			if frame[i-r.W] != body && frame[i+r.W] != body {
				continue
			}
			left, right := x, x
			for left > 0 && (frame[i-x+left-1] == body || frame[i-x+left-1] == eye) {
				left--
			}
			for right+1 < r.W && (frame[i-x+right+1] == body || frame[i-x+right+1] == eye) {
				right++
			}
			if right-left >= 10 {
				// In the usual pose the 11-pixel face is flanked by arms.
				inset := (right-left-10)/2 + 1
				left += inset
				right -= inset
			}
			if right-left < 3 {
				continue
			}
			out[i] = led
			for dy := -1; dy <= 1; dy++ {
				for dx := max(-3, left-x); dx <= min(3, right-x); dx++ {
					j := i + dy*r.W + dx
					if frame[j] == body {
						out[j] = visor
					}
				}
			}
		}
		for i, c := range out {
			if c != body || i+r.W >= len(out) || frame[i+r.W] == body {
				continue
			}
			if i%r.W > 0 && i%r.W < r.W-1 && frame[i-1] != body && frame[i+1] != body {
				out[i] = boot
			} else if frame[i+r.W] != eye {
				out[i] = rim
			}
		}
		r.Frames[k] = string(out)
	}
	return r
}

var moments sync.Map

// variants are the other characters: each one redraws the source stickers.
var variants = map[string]func(rawAnim) rawAnim{"codex": codex, "opencode": opencode, "deepseek": deepseekSmall, "gemini": gemini}

// webVariants replace a variant in the browser, which can show more detail.
var webVariants = map[string]func(rawAnim) rawAnim{"deepseek": deepseek}

// Moment returns a sticker redrawn as one of the variants.
func Moment(variant, name string) ([]byte, error) {
	redraw := webVariants[variant]
	if redraw == nil {
		redraw = redrawAs(variant)
	}
	if redraw == nil {
		return nil, fs.ErrNotExist
	}
	if !fs.ValidPath(name) || strings.Contains(name, "/") || !strings.HasSuffix(name, ".json") {
		return nil, fs.ErrNotExist
	}
	if b, ok := moments.Load(variant + "/" + name); ok {
		return b.([]byte), nil
	}
	b, err := dataFS.ReadFile("data/moments/" + name)
	if err != nil {
		return nil, err
	}
	var raw rawAnim
	if err = json.Unmarshal(b, &raw); err != nil {
		return nil, err
	}
	b, err = json.Marshal(redraw(raw))
	if err == nil {
		moments.Store(variant+"/"+name, b)
	}
	return b, err
}
