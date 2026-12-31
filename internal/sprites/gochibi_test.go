package sprites

import (
	"encoding/json"
	"regexp"
	"testing"
)

func TestGoChibi(t *testing.T) {
	for model, want := range map[string]string{
		"opencode-go/kimi-k3":                  "kimi-k3",
		"local/qwen4-35b-a3b":                  "qwen4-35b-a3b",
		"local/gemma3-12b-abliterated":         "gemma3-12b-abliterated",
		"opencode/hy4-flash-free":              "hy4-flash",
		"z-ai/GLM-5.3":                         "glm-5.3",
		"glm-5.3:free":                         "glm-5.3",
		"opencode/iceman-free":                 "iceman-contributor-free",
		"opencode-go/iceman-contributor-free":  "iceman-contributor-free",
		"opencode-go/beam-contributor":         "beam-contributor",
		"opencode/big-pickle":                  "big-pickle",
		"opencode/nemotron-3.5-lightning-free": "nemotron-3.5-lightning",
		"opencode/nemotron-3.5-super-vl-free":  "nemotron-3.5-super-vl",
		"opencode/flint-v1.1-free":             "flint-v1.1",
		"glm-5.2":                              "",
		"claude-opus-5-6":                      "",
		"/":                                    "",
		"":                                     "",
	} {
		if got := GoChibi(model); got != want {
			t.Errorf("%q: %q, want %q", model, got, want)
		}
	}
}

func TestGoChibiData(t *testing.T) {
	var doc struct {
		Colours map[string]string
		Faces   map[string][]string
		Deco    map[string][][3]any
		Chibis  []struct {
			ID, Name, Shell, Rim, Feet, Visor, Led, Face string
			Deco                                         []string
		}
	}
	if err := json.Unmarshal(GoChibis(), &doc); err != nil || len(doc.Chibis) != 40 {
		t.Fatal(err, len(doc.Chibis))
	}
	colour := func(c rune) bool { return c == '.' || c == 'S' || c == 'R' || c == 'L' || doc.Colours[string(c)] != "" }
	for n, rows := range doc.Faces {
		if len(rows) != 4 {
			t.Error(n, "is not 4 rows high")
		}
		for _, row := range rows {
			if len(row) != 9 {
				t.Errorf("%s: %q is not 9 wide", n, row)
			}
			for _, c := range row {
				if !colour(c) {
					t.Errorf("%s: no colour %q", n, c)
				}
			}
		}
	}
	for n, parts := range doc.Deco {
		for _, p := range parts {
			for _, row := range p[2].([]any) {
				for _, c := range row.(string) {
					if !colour(c) {
						t.Errorf("%s: no colour %q", n, c)
					}
				}
			}
		}
	}
	hex := regexp.MustCompile(`^#[0-9a-f]{6}$`)
	seen := map[string]bool{}
	for _, c := range doc.Chibis {
		if seen[c.ID] || seen[c.Shell] || c.Name == "" {
			t.Error(c.ID, "is not unique")
		}
		seen[c.ID], seen[c.Shell] = true, true
		for _, h := range []string{c.Shell, c.Rim, c.Feet, c.Visor, c.Led} {
			if !hex.MatchString(h) {
				t.Errorf("%s: colour %q", c.ID, h)
			}
		}
		if doc.Faces[c.Face] == nil {
			t.Error(c.ID, "has no face", c.Face)
		}
		for _, d := range c.Deco {
			if doc.Deco[d] == nil {
				t.Error(c.ID, "has no", d)
			}
		}
		if a := Get(c.ID + "/working"); a == Get("idle") || a.Name != "working" {
			t.Error(c.ID, "is not drawn in the terminal")
		}
		if _, err := Moment(c.ID, "todo.json"); err != nil {
			t.Error(c.ID, err)
		}
	}
}
