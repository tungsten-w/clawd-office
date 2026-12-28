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
