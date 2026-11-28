package sprites

import (
	"strings"
	"testing"
	"time"

	"github.com/charmbracelet/x/ansi"
)

var states = []string{"idle", "working", "thinking", "waiting", "sleeping", "error", "delegating"}

func TestAllStateAnimationsEmbedded(t *testing.T) {
	for _, s := range states {
		a := Get(s)
		if a.Name != s {
			t.Fatalf("%s missing (got %s)", s, a.Name)
		}
		if a.W != 23 || a.H != 24 || len(a.Frames) < 2 {
			t.Fatalf("%s: %dx%d %d frames", s, a.W, a.H, len(a.Frames))
		}
	}
	if Get("nope").Name != "idle" {
		t.Fatal("fallback")
	}
}

func TestRenderSize(t *testing.T) {
	a := Get("working")
	for _, p := range []Profile{TrueColor, ANSI256} {
		lines := a.Render(3, RGB{30, 30, 40}, p)
		if len(lines) != 12 {
			t.Fatalf("lines = %d", len(lines))
		}
		for _, l := range lines {
			if w := ansi.StringWidth(l); w != 23 {
				t.Fatalf("width %d: %q", w, l)
			}
			if !strings.HasSuffix(l, "\x1b[0m") {
				t.Fatal("no reset")
			}
		}
	}
	if !strings.Contains(a.Render(0, RGB{}, ANSI256)[6], "38;5;") {
		t.Fatal("256 profile not used")
	}
}

func TestFrameAtLoops(t *testing.T) {
	a := Get("thinking")
	if a.FrameAt(0) != 0 {
		t.Fatal()
	}
	if a.FrameAt(a.total) != 0 || a.FrameAt(a.total-time.Millisecond) != len(a.Frames)-1 {
		t.Fatal("loop")
	}
}

func TestTo256(t *testing.T) {
	if to256(RGB{0, 0, 0}) != 16 && to256(RGB{0, 0, 0}) != 232 {
		t.Fatal("black")
	}
	if to256(RGB{255, 0, 0}) != 196 {
		t.Fatal(to256(RGB{255, 0, 0}))
	}
}
