package sprites

import (
	"encoding/json"
	"slices"
	"testing"
)

func TestVariantAnimations(t *testing.T) {
	for variant := range variants {
		t.Run(variant, func(t *testing.T) { testVariant(t, variant) })
	}
	if _, err := Moment("nobody", "todo.json"); err == nil {
		t.Fatal("unknown variant served")
	}
}

func testVariant(t *testing.T, variant string) {
	for _, state := range states {
		a, b := Get(state), Get(variant+"/"+state)
		if a == b || b.Name != state || !slices.Equal(a.Delays, b.Delays) {
			t.Fatal(state)
		}
	}
	entries, err := dataFS.ReadDir("data/moments")
	if err != nil || len(entries) < 40 {
		t.Fatal(err)
	}
	for _, entry := range entries {
		name := entry.Name()
		data, err := Moment(variant, name)
		if err != nil {
			t.Fatal(name, err)
		}
		var r rawAnim
		if err = json.Unmarshal(data, &r); err != nil {
			t.Fatal(name, err)
		}
		if _, err = decode(r); err != nil || slices.Contains(r.Palette, "d77757") {
			t.Fatal(name, err)
		}
	}
}

func TestDeepseekParts(t *testing.T) {
	art := deepseekArt()
	for _, n := range []string{"head", "cowlick", "badge", "bow", "body", "tail0", "tail1", "legs", "legsA", "legsB", "legsSit", "armDown", "armOut", "armUp", "armFwd", "eyeOpen", "eyeUp", "eyeClosed", "eyeHappy", "eyeX", "eyeSqueeze", "blush", "mouth", "mouthOpen"} {
		p, ok := art.Parts[n]
		if !ok {
			t.Fatal("missing part", n)
		}
		for _, row := range p.Rows {
			if len(row) != len(p.Rows[0]) {
				t.Error(n, "uneven rows")
			}
			for _, c := range row {
				if c != '.' && art.Palette[string(c)] == "" {
					t.Errorf("%s: no colour %q", n, c)
				}
			}
		}
	}
	b, err := Moment("deepseek", "todo.json")
	var r rawAnim
	if err != nil || json.Unmarshal(b, &r) != nil || r.Scale != 2 || r.W != 46 || r.H != 62 {
		t.Fatal(err, r.Scale, r.W, r.H)
	}
}
