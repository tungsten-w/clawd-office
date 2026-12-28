package sprites

import (
	"slices"
	"strconv"
	"strings"
)

// torso is the trunk of one character in a frame: columns l..r, rows t..b,
// without the arms (outside l..r) and the legs (below b).
type torso struct{ l, r, t, b int }

// deepseek dresses the embedded stickers as the little blue whale maid: frilled
// headband, blue hair, a face, navy dress with a white apron, fin ears and a
// whale tail. Grid, poses, props and timing stay those of the source (see
// data/NOTICE.md).
func deepseek(r rawAnim) rawAnim {
	index := slices.Index(r.Palette, "d77757")
	if index < 0 || len(r.Palette)+8 > len(paletteChars) {
		return r
	}
	isBody := map[byte]bool{paletteChars[index]: true}
	eye := byte(0)
	if i := slices.Index(r.Palette, "1a1a1a"); i >= 0 {
		eye = paletteChars[i]
	}
	extra := paletteChars[len(r.Palette):]
	r.Palette = slices.Clone(r.Palette)
	r.Palette[index] = "3f63cf"
	if r.Name == "ultrathink" {
		// The body heats up through a gradient of its own colours. Swapping
		// red and blue makes the hair glow from blue instead of from orange.
		// The light bulb above has its own: the body is the largest area.
		for _, f := range r.Frames {
			body, most := byte('.'), 40
			for i := range r.Palette {
				if n := strings.Count(f, paletteChars[i:i+1]); n > most {
					body, most = paletteChars[i], n
				}
			}
			i := strings.IndexByte(paletteChars, body)
			if i < 0 || isBody[body] {
				continue
			}
			isBody[body] = true
			if v, err := strconv.ParseUint(r.Palette[i], 16, 32); err == nil {
				s := strconv.FormatUint(v&0xff<<16|v&0xff00|v>>16, 16)
				r.Palette[i] = strings.Repeat("0", 6-len(s)) + s
			}
		}
	}
	r.Palette = append(r.Palette, "f7f8ff", "7dbcf8", "2f4aa8", "27315f", "ffe3d6", "ff9fae", "43b9f5", "16245c")
	frill, tip, fin, navy, skin, blush, bow, iris := extra[0], extra[1], extra[2], extra[3], extra[4], extra[5], extra[6], extra[7]

	frames := make([][]torso, len(r.Frames))
	free := [2]int{} // room for the tail on the left and on the right
	for k, f := range r.Frames {
		frames[k] = torsos(f, r.W, r.H, isBody, eye)
		for _, b := range frames[k] {
			for side := range free {
				for _, i := range tail(b, side == 1, r.W, r.H) {
					if f[i] == '.' {
						free[side]++
					}
				}
			}
		}
	}
	right := free[1] >= free[0]

	r.Frames = slices.Clone(r.Frames)
	for k, frame := range r.Frames {
		out := []byte(frame)
		own := func(x, y int) bool {
			return x >= 0 && x < r.W && y >= 0 && y < r.H && (isBody[frame[y*r.W+x]] || eye != 0 && frame[y*r.W+x] == eye)
		}
		put := func(x, y int, c byte) { // body pixels only, never a prop
			if own(x, y) && isBody[frame[y*r.W+x]] {
				out[y*r.W+x] = c
			}
		}
		behind := func(i int, c byte) {
			if out[i] == '.' {
				out[i] = c
			}
		}
		for _, b := range frames[k] {
			// Face: around the eyes, or at its usual height when they are shut.
			fl, fr, ft, fb := b.l+2, b.r-2, b.t+2, b.t+3
			first := true
			for y := b.t; y <= b.b; y++ {
				for x := b.l; x <= b.r; x++ {
					if eye == 0 || frame[y*r.W+x] != eye {
						continue
					}
					out[y*r.W+x] = iris
					if first {
						ft, fb, first = y, y, false
					}
					fl, fr, fb = min(fl, x), max(fr, x), max(fb, y)
				}
			}
			ft, fb = max(ft, b.t+1), min(fb+1, b.b-1)
			for y := b.t; y <= b.b; y++ {
				for x := b.l; x <= b.r; x++ {
					switch edge := x == b.l || x == b.r; {
					case y == b.t:
						put(x, y, frill)
					case y >= max(ft, b.t+2) && y <= fb && x >= fl && x <= fr:
						if y == fb && (x == fl || x == fr) {
							put(x, y, blush)
						} else {
							put(x, y, skin)
						}
					case edge && y == b.t+1:
						put(x, y, bow)
					case edge && y > fb:
						put(x, y, tip)
					case y > fb && y >= b.b-1:
						if m := (b.l + b.r) / 2; x >= m-2 && x <= m+2 && y == b.b {
							put(x, y, frill)
						} else {
							put(x, y, navy)
						}
					}
				}
			}
			// Socks and shoes.
			for y := b.b + 1; y < r.H && y <= b.b+3; y++ {
				for x := b.l; x <= b.r; x++ {
					if own(x, y+1) {
						put(x, y, frill)
					} else {
						put(x, y, fin)
					}
				}
			}
			// Sleeves, with the hand at the far end.
			for _, d := range []int{-1, 1} {
				from := b.l
				if d > 0 {
					from = b.r
				}
				for n := 1; n <= 3; n++ {
					x := from + d*n
					if slices.ContainsFunc(frames[k], func(o torso) bool { return o != b && x >= o.l && x <= o.r }) {
						break
					}
					for y := b.t - 3; y <= b.b+1; y++ {
						if own(x+d, y) {
							put(x, y, navy)
						} else {
							put(x, y, skin)
						}
					}
				}
				for n := 1; n <= 2; n++ {
					if x := from + d*n; x >= 0 && x < r.W && b.t+2 < r.H {
						behind((b.t+2)*r.W+x, fin)
					}
				}
			}
			for _, i := range tail(b, right, r.W, r.H) {
				behind(i, fin)
			}
		}
		r.Frames[k] = string(out)
	}
	return r
}

// torsos finds the characters of a frame. Arms are at most three pixels high,
// so a trunk is a run of columns where the body is higher than that.
func torsos(f string, w, h int, isBody map[byte]bool, eye byte) []torso {
	at := func(x, y int) bool { c := f[y*w+x]; return isBody[c] || eye != 0 && c == eye }
	find := func(tall int) (out []torso) {
		start := -1
		for x := 0; x <= w; x++ {
			n := 0
			for y := 0; x < w && y < h; y++ {
				if at(x, y) {
					n++
				}
			}
			if n >= tall {
				if start < 0 {
					start = x
				}
				continue
			}
			if start >= 0 && x-start >= 5 {
				b := torso{start, x - 1, -1, -1}
				for y := 0; y < h; y++ {
					n := 0
					for i := b.l; i <= b.r; i++ {
						if at(i, y) {
							n++
						}
					}
					if 5*n >= 3*(b.r-b.l+1) {
						if b.t < 0 {
							b.t = y
						}
						b.b = y
					}
				}
				if b.t >= 0 {
					out = append(out, b)
				}
			}
			start = -1
		}
		return out
	}
	for tall := 4; tall > 1; tall-- { // squashed or half hidden bodies
		if out := find(tall); out != nil {
			return out
		}
	}
	return nil
}

// tail lists the pixels of the whale tail, curling up beside the legs.
func tail(b torso, right bool, w, h int) []int {
	var out []int
	for _, p := range [][2]int{{1, 0}, {1, 1}, {2, 1}, {3, 0}, {2, -1}, {4, -1}} {
		x, y := b.r+p[0], b.b+p[1]
		if !right {
			x = b.l - p[0]
		}
		if x >= 0 && x < w && y >= 0 && y < h {
			out = append(out, y*w+x)
		}
	}
	return out
}
