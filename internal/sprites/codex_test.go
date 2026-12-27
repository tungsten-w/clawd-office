package sprites

import (
	"encoding/json"
	"slices"
	"testing"
)

func TestCodexAnimations(t *testing.T) {
	for _, state := range states {
		a, b := Get(state), Get("codex/"+state)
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
		data, err := CodexMoment(name)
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
