// Command spriteconv converts clawd-stickers GIFs (CC BY-NC-SA 4.0, see
// internal/sprites/data/NOTICE.md) into the compact frame format embedded
// in the binary. Run via `go generate ./internal/sprites` with
// CLAWD_STICKERS pointing at a clone of github.com/alwinecor/clawd-stickers.
//
// Each sticker is a 288x288 GIF drawn on a 24x24 grid of 12px "pixels".
// We sample the centre of every grid cell, make the background
// transparent, crop all animations to one shared bounding box (so the head
// does not jump when the state changes) and write one JSON file per
// animation.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/gif"
	"log"
	"os"
	"path/filepath"
	"strings"
)

type anim struct {
	Name    string   `json:"name"`
	Source  string   `json:"source"`
	W       int      `json:"w"`
	H       int      `json:"h"`
	Palette []string `json:"palette"` // index 0 of a frame string ('.') is transparent
	Delays  []int    `json:"delays"`  // milliseconds
	Frames  []string `json:"frames"`  // W*H chars per frame: '.' transparent, else paletteChars[i]
}

type grid struct {
	delays []int
	frames [][]color.RGBA // len W*H, A==0 transparent
}

func main() {
	src := flag.String("src", os.Getenv("CLAWD_STICKERS"), "path to clawd-stickers clone")
	out := flag.String("out", "data", "output directory")
	cell := flag.Int("cell", 12, "source pixels per logical pixel")
	set := flag.String("set", "gif", "sticker set directory under dev-life (gif or gif-dark)")
	names := flag.String("anims", "", "comma list of name=sticker")
	all := flag.Bool("all", false, "convert every sticker of the set (name = sticker file name)")
	flag.Parse()
	if *src == "" {
		log.Fatal("set -src or CLAWD_STICKERS to a clawd-stickers clone")
	}

	type job struct{ name, sticker string }
	var jobs []job
	if *all {
		files, err := filepath.Glob(filepath.Join(*src, "dev-life", *set, "*.gif"))
		must(err)
		var list []string
		for _, f := range files {
			n := strings.TrimSuffix(filepath.Base(f), ".gif")
			list = append(list, n+"="+n)
		}
		*names = strings.Join(list, ",")
	}
	for _, kv := range strings.Split(*names, ",") {
		n, s, ok := strings.Cut(kv, "=")
		if !ok {
			log.Fatalf("bad -anims entry %q", kv)
		}
		jobs = append(jobs, job{n, s})
	}

	grids := map[string]grid{}
	size := 0
	minX, minY, maxX, maxY := 1<<30, 1<<30, -1, -1
	for _, j := range jobs {
		g, n := load(filepath.Join(*src, "dev-life", *set, j.sticker+".gif"), *cell)
		size = n
		for _, f := range g.frames {
			for i, c := range f {
				if c.A == 0 {
					continue
				}
				x, y := i%n, i/n
				minX, minY = min(minX, x), min(minY, y)
				maxX, maxY = max(maxX, x), max(maxY, y)
			}
		}
		grids[j.name] = g
	}
	// Even height so half-block rows pair up cleanly.
	if (maxY-minY+1)%2 == 1 {
		if minY > 0 {
			minY--
		} else {
			maxY++
		}
	}
	w, h := maxX-minX+1, maxY-minY+1
	fmt.Printf("crop %dx%d at (%d,%d) of %dx%d\n", w, h, minX, minY, size, size)

	must(os.MkdirAll(*out, 0o755))
	for _, j := range jobs {
		g := grids[j.name]
		a := anim{Name: j.name, Source: *set + "/" + j.sticker + ".gif", W: w, H: h, Delays: g.delays}
		pal := map[color.RGBA]int{}
		for _, f := range g.frames {
			var sb strings.Builder
			for y := minY; y <= maxY; y++ {
				for x := minX; x <= maxX; x++ {
					c := color.RGBA{}
					if y < size {
						c = f[y*size+x]
					}
					if c.A == 0 {
						sb.WriteByte('.')
						continue
					}
					idx, ok := pal[c]
					if !ok {
						idx = len(a.Palette)
						pal[c] = idx
						a.Palette = append(a.Palette, fmt.Sprintf("%02x%02x%02x", c.R, c.G, c.B))
					}
					sb.WriteByte(paletteChar(j.name, idx))
				}
			}
			a.Frames = append(a.Frames, sb.String())
		}
		b, _ := json.Marshal(a)
		must(os.WriteFile(filepath.Join(*out, j.name+".json"), b, 0o644))
		fmt.Printf("%-10s <- %-14s %2d frames, %d colours\n", j.name, j.sticker, len(a.Frames), len(a.Palette))
	}
}

// load decodes and composites a GIF, then samples it on the logical grid.
func load(path string, cell int) (grid, int) {
	f, err := os.Open(path)
	must(err)
	defer f.Close()
	g, err := gif.DecodeAll(f)
	must(err)
	bounds := image.Rect(0, 0, g.Config.Width, g.Config.Height)
	n := g.Config.Width / cell
	canvas := image.NewRGBA(bounds)
	var bg color.RGBA
	var out grid
	for i, fr := range g.Image {
		prev := image.NewRGBA(bounds)
		copy(prev.Pix, canvas.Pix)
		draw.Draw(canvas, fr.Bounds(), fr, fr.Bounds().Min, draw.Over)
		if i == 0 {
			bg = canvas.RGBAAt(0, 0)
		}
		cells := make([]color.RGBA, n*n)
		for y := 0; y < n; y++ {
			for x := 0; x < n; x++ {
				c := canvas.RGBAAt(x*cell+cell/2, y*cell+cell/2)
				if c.A < 128 || near(c, bg) {
					c = color.RGBA{}
				} else {
					c.A = 255
				}
				cells[y*n+x] = c
			}
		}
		out.frames = append(out.frames, cells)
		d := 100
		if i < len(g.Delay) && g.Delay[i] > 0 {
			d = g.Delay[i] * 10
		}
		out.delays = append(out.delays, d)
		switch {
		case i < len(g.Disposal) && g.Disposal[i] == gif.DisposalBackground:
			draw.Draw(canvas, fr.Bounds(), image.Transparent, image.Point{}, draw.Src)
		case i < len(g.Disposal) && g.Disposal[i] == gif.DisposalPrevious:
			copy(canvas.Pix, prev.Pix)
		}
	}
	return out, n
}

func near(a, b color.RGBA) bool {
	d := func(x, y uint8) int {
		if x > y {
			return int(x - y)
		}
		return int(y - x)
	}
	return d(a.R, b.R)+d(a.G, b.G)+d(a.B, b.B) < 24
}

func must(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

// paletteChars maps a palette index to the character stored in a frame.
const paletteChars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"

func paletteChar(name string, idx int) byte {
	if idx >= len(paletteChars) {
		log.Fatalf("%s: palette too large (%d colours)", name, idx+1)
	}
	return paletteChars[idx]
}
