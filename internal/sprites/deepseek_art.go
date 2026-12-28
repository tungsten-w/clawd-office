package sprites

import (
	"encoding/json"
	"slices"
	"sync"
)

// The detailed DeepSeek is made of parts (head, eyes, arms, legs, tail) drawn
// on half pixels. pixels.js assembles the same parts for the scene; here they
// play the source stickers.

type part struct {
	X    int      `json:"x"`
	Y    int      `json:"y"`
	Rows []string `json:"rows"`
}

const (
	partsW   = 28 // width the parts are mirrored in
	partsPad = 4  // room around it for the tail, on either side
	partsH   = 32
	grow     = 7 // source pixels by which she is taller than Clawd
)

// DeepseekParts is the JSON description of the character.
func DeepseekParts() []byte {
	b, _ := dataFS.ReadFile("data/deepseek/parts.json") // embedded, checked by tests
	return b
}

var deepseekArt = sync.OnceValue(func() (art struct {
	Palette map[string]string
	Parts   map[string]part
}) {
	if err := json.Unmarshal(DeepseekParts(), &art); err != nil {
		panic(err)
	}
	return art
})

type dsPose struct {
	eye, legs, tail, left, right string
	look                         int
	open                         bool // mouth
	tailLeft                     bool
}

// dsImage assembles one pose: partsH rows of partsW+2*partsPad palette letters.
func dsImage(p dsPose) [][]byte {
	out := make([][]byte, partsH)
	for y := range out {
		out[y] = slices.Repeat([]byte{'.'}, partsW+2*partsPad)
	}
	put := func(name string, dx int, mirror bool) {
		q := deepseekArt().Parts[name]
		for j, row := range q.Rows {
			for i := range len(row) {
				x := q.X + i
				if mirror {
					x = partsW - 1 - x
				}
				x += dx + partsPad
				if row[i] != '.' && x >= 0 && x < len(out[0]) && q.Y+j < partsH {
					out[q.Y+j][x] = row[i]
				}
			}
		}
	}
	put(p.tail, 0, p.tailLeft)
	put(p.legs, 0, false)
	put("body", 0, false)
	arm := func(name string, mirror, front bool) {
		if (name == "armUp") == front {
			put(name, 0, mirror)
		}
	}
	arm(p.left, false, false)
	arm(p.right, true, false)
	for _, n := range []string{"head", "cowlick", "badge", "bow"} {
		put(n, 0, false)
	}
	for _, n := range []string{"blush", p.eye} {
		put(n, p.look, false)
		put(n, p.look, true)
	}
	if p.open {
		put("mouthOpen", p.look, false)
	} else {
		put("mouth", p.look, false)
	}
	arm(p.left, false, true)
	arm(p.right, true, true)
	return out
}

// deepseek replays a source sticker with the detailed character, on a grid
// twice as fine and with grow more rows above her. Props keep their drawing:
// those over the head move up with it, those in front of the body stay there.
func deepseek(r rawAnim) rawAnim {
	index := slices.Index(r.Palette, "d77757")
	if index < 0 {
		return r
	}
	isBody := bodyColours(r, index)
	eye := byte(0)
	if i := slices.Index(r.Palette, "1a1a1a"); i >= 0 {
		eye = paletteChars[i]
	}
	art := deepseekArt()
	colour := map[byte]byte{}
	pal := slices.Clone(r.Palette)
	pal[index] = art.Palette["H"]
	letters := make([]string, 0, len(art.Palette))
	for k := range art.Palette {
		letters = append(letters, k)
	}
	slices.Sort(letters)
	if len(isBody) > 1 { // the body gradient is not drawn any more: reuse its slots
		for i := range pal {
			if isBody[paletteChars[i]] && len(letters) > 0 {
				pal[i], colour[letters[0][0]] = art.Palette[letters[0]], paletteChars[i]
				letters = letters[1:]
			}
		}
	}
	if len(pal)+len(letters) > len(paletteChars) {
		return r
	}
	for _, k := range letters {
		colour[k[0]] = paletteChars[len(pal)]
		pal = append(pal, art.Palette[k])
	}

	W, H := r.W*2, (r.H+grow)*2
	frames := make([]string, len(r.Frames))
	before := 0.0 // where she stood in the previous frame, when alone
	for k, f := range r.Frames {
		bodies := whole(torsos(f, r.W, r.H, isBody, eye))
		at := make([]float64, len(bodies)) // middle of each body, in columns
		for i, b := range bodies {
			at[i] = float64(b.l+b.r) / 2
			if len(bodies) == 1 && b.r-b.l < 8 { // half out of sight
				switch {
				case b.l <= 2:
					at[i] = float64(b.r) - 5
				case b.r >= r.W-3:
					at[i] = float64(b.l) + 5
				case before != 0:
					at[i] = before
				}
			}
		}
		before = 0
		if len(bodies) == 1 {
			before = at[0]
		}
		out := slices.Repeat([]byte{'.'}, W*H)
		dot := func(x, y int, c byte) { // one source pixel
			for _, i := range []int{0, 1, W, W + 1} {
				if j := y*2*W + x*2 + i; y >= 0 && j < len(out) {
					out[j] = c
				}
			}
		}
		own := func(x, y int) bool {
			return x >= 0 && x < r.W && y >= 0 && y < r.H && isBody[f[y*r.W+x]]
		}
		// The eye colour also serves for some props: it is an eye in a trunk.
		inside := func(x, y int) bool {
			return slices.ContainsFunc(bodies, func(b torso) bool { return x >= b.l && x <= b.r && y >= b.t && y <= b.b })
		}
		type blob struct {
			px          []int
			bottom, top int
			l, r        int
			in, before  int // pixels over a trunk, and over a whole body
		}
		var blobs []blob
		seen := make([]bool, len(f))
		prop := func(i int) bool {
			return f[i] != '.' && !isBody[f[i]] && !(f[i] == eye && inside(i%r.W, i/r.W))
		}
		for i := range len(f) {
			if seen[i] || !prop(i) {
				continue
			}
			b, todo := blob{l: r.W, top: i / r.W}, []int{i}
			seen[i] = true
			for len(todo) > 0 {
				p := todo[len(todo)-1]
				todo = todo[:len(todo)-1]
				x, y := p%r.W, p/r.W
				b.px, b.bottom, b.l, b.r = append(b.px, p), max(b.bottom, y), min(b.l, x), max(b.r, x)
				if inside(x, y) {
					b.in++
				}
				if slices.ContainsFunc(bodies, func(o torso) bool { return x >= o.l && x <= o.r && y >= o.t && y <= max(o.b, o.t+8) }) {
					b.before++
				}
				for dy := -1; dy <= 1; dy++ {
					for dx := -1; dx <= 1; dx++ {
						if n := (y+dy)*r.W + x + dx; x+dx >= 0 && x+dx < r.W && y+dy >= 0 && y+dy < r.H && !seen[n] && prop(n) {
							seen[n] = true
							todo = append(todo, n)
						}
					}
				}
			}
			blobs = append(blobs, b)
		}
		front := func(b blob) bool {
			return b.in >= 3 || b.before >= 3 && slices.ContainsFunc(bodies, func(o torso) bool { return b.top >= o.t-1 })
		}
		// A hat or a pile sits on her own head, wherever that is.
		worn := func(b blob) int {
			for i, o := range bodies {
				if gap := o.t - b.bottom; gap >= 0 && gap <= 2 && b.r-b.l >= 5 && b.r-b.l < 15 && b.l <= o.l+4 && b.r >= o.r-4 {
					return i
				}
			}
			return -1
		}
		heads := make([]int, len(bodies)) // top row of each drawing
		drawBlob := func(b blob) {
			// The canvas grew at the top: what floats over the head stays up there.
			up := 0
			if i := worn(b); i >= 0 {
				up = heads[i] + 2 - b.bottom
			} else if b.bottom >= 15 || b.before > 0 {
				up = grow
			}
			for _, p := range b.px {
				dot(p%r.W, p/r.W+up, f[p])
			}
		}
		if len(bodies) == 0 { // only a limb or a hat in sight
			for i := range len(f) {
				if isBody[f[i]] {
					dot(i%r.W, i/r.W+grow, colour['H'])
				}
			}
		}
		for _, b := range blobs {
			if !front(b) && worn(b) < 0 {
				drawBlob(b)
			}
		}
		for i, b := range bodies {
			heads[i] = drawDeepseek(out, W, H, f, r, b, at[i], bodies, k, own, eye, func(c byte) byte { return colour[c] })
		}
		for _, b := range blobs {
			if front(b) || worn(b) >= 0 {
				drawBlob(b)
			}
		}
		frames[k] = string(out)
	}
	r.W, r.H, r.Scale, r.Palette, r.Frames = W, H, 2, pal, frames
	return r
}

// drawDeepseek reads the pose of one source body and draws her in its place.
// It returns the row of the top of her head.
func drawDeepseek(out []byte, W, H int, f string, r rawAnim, b torso, middle float64, all []torso, k int, own func(x, y int) bool, eye byte, colour func(byte) byte) int {
	pose := dsPose{eye: "eyeOpen", legs: "legs", tail: "tail0", left: "armDown", right: "armDown"}
	if k/4%2 == 1 {
		pose.tail = "tail1"
	}
	// Eyes: their columns give the look, their shape the expression.
	var xs, ys []int
	for y := b.t; y <= b.b; y++ {
		for x := b.l; x <= b.r; x++ {
			if eye != 0 && f[y*r.W+x] == eye {
				xs, ys = append(xs, x), append(ys, y)
			}
		}
	}
	mid := (b.l + b.r) / 2
	if len(xs) == 0 {
		pose.eye = "eyeClosed"
	} else {
		tall := slices.Max(ys) - slices.Min(ys) + 1
		switch {
		case tall == 1:
			pose.eye = "eyeClosed"
		case len(xs) >= 6 && tall >= 3:
			pose.eye, pose.open = "eyeSqueeze", true
		case len(xs) >= 6:
			pose.eye, pose.open = "eyeHappy", true
		}
		sum := 0
		for _, x := range xs {
			sum += x
		}
		pose.look = max(-2, min(2, (2*sum/len(xs)-(b.l+b.r))/2))
	}
	pose.tailLeft = pose.look > 0
	// Arms: the height of the pixels just outside the trunk.
	arm := func(x, d int) string {
		if x += d; slices.ContainsFunc(all, func(o torso) bool { return o != b && x >= o.l-1 && x <= o.r+1 }) {
			return "armDown"
		}
		for y := b.t - 4; y <= b.b+1; y++ {
			if own(x+d, y) || own(x, y) {
				switch {
				case y <= b.t+1:
					return "armUp"
				case y == b.t+2:
					return "armOut"
				}
				break
			}
		}
		return "armDown"
	}
	pose.left, pose.right = arm(b.l, -1), arm(b.r, 1)
	// Legs: standing, walking when one foot is higher, hidden otherwise.
	foot := func(from, to int) int {
		low := b.b
		for y := b.b + 1; y <= b.b+3; y++ {
			for x := from; x <= to; x++ {
				if own(x, y) {
					low = y
				}
			}
		}
		return low
	}
	fl, fr := foot(b.l, mid), foot(mid+1, b.r)
	switch {
	case fl > fr:
		pose.legs = "legsB"
	case fr > fl:
		pose.legs = "legsA"
	case fl == b.b:
		pose.legs = "legsSit"
	}
	img := dsImage(pose)

	// Size: hers at rest, following the source when it is squashed or small.
	wide := float64(b.r-b.l+1) / 11
	high := float64(b.b-b.t+1) / 7
	below := (b.b + 1) * r.W
	covered := 0 // the trunk goes on behind a prop
	if below < len(f) {
		for x := b.l; x <= b.r; x++ {
			if c := f[below+x]; c != '.' && !own(x, b.b+1) {
				covered++
			}
		}
	}
	bottom := (max(fl, fr) + 1 + grow) * 2
	if covered > (b.r-b.l)/2 {
		high = max(wide, high)
		bottom = (b.t+grow)*2 - 14 + int(32*min(high, 1))
	}
	if len(all) == 1 && wide < .75 {
		wide, high = 1, 1
		bottom = min(H-4, (b.t+grow)*2-14+partsH) // only her top is known
	}
	if wide > .75 && (wide < 1.1 || high > .8) {
		wide = 1
	}
	if wide < .75 { // several bodies side by side
		wide = max(wide, .6)
		high = wide * min(1, high*7/4)
	}
	high = max(.45, min(1.12, high))
	wide = max(.5, min(1.3, wide))
	h, w := int(float64(partsH)*high+.5), int(float64(partsW+2*partsPad)*wide+.5)
	x0 := int(2*middle) + 1 - w/2
	for y := range h {
		for x := range w {
			c := img[y*partsH/h][x*len(img[0])/w]
			X, Y := x0+x, bottom-h+y
			if c != '.' && X >= 0 && X < W && Y >= 0 && Y < H {
				out[Y*W+X] = colour(c)
			}
		}
	}
	return (bottom - h) / 2
}

// whole joins the halves of a trunk that a prop in front cuts in two.
func whole(in []torso) []torso {
	var out []torso
	for _, b := range in {
		if n := len(out) - 1; n >= 0 && b.l-out[n].r <= 4 && b.r-out[n].l < 11 {
			out[n] = torso{out[n].l, b.r, min(out[n].t, b.t), max(out[n].b, b.b)}
			continue
		}
		out = append(out, b)
	}
	return out
}

// bodyColours lists the letters of the body: one colour, or in ultrathink a
// whole gradient, and in banned a grey. There the body is the largest area of
// the lower half of the frame.
func bodyColours(r rawAnim, index int) map[byte]bool {
	out := map[byte]bool{paletteChars[index]: true}
	if r.Name != "ultrathink" && r.Name != "banned" {
		return out
	}
	for _, f := range r.Frames {
		var n [256]int
		for i := 13 * r.W; i < len(f); i++ {
			n[f[i]]++
		}
		n['.'] = 0
		best := byte(0)
		for i := range r.Palette {
			if c := paletteChars[i]; n[c] > n[best] {
				best = c
			}
		}
		if n[best] > 40 {
			out[best] = true
		}
	}
	return out
}
