package office

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/mesh"
)

func seatWorld(t *testing.T) *world {
	w := newWorld(t, "ada")
	view := w.s.View
	w.s.View = func() mesh.View { v := view(); v.Machines[0].Self = true; return v }
	w.s.Launch = func(string) error { return nil }
	w.s.Models = func() []SeatModel {
		return []SeatModel{
			{Provider: "codex", ID: "gpt-x", Name: "GPT X"},
			{Provider: "opencode", ID: "opencode/old", Released: 1, Context: 200000},
			{Provider: "opencode", ID: "opencode/deepseek-new", Released: 3, Context: 200000},
			{Provider: "opencode", ID: "acme/tiny", Released: 9, Context: 8000},
			{Provider: "opencode", ID: "--auto", Released: 10},
		}
	}
	return w
}

func seatLaunch(n int, seats ...any) map[string]any {
	return map[string]any{"but": "a villa", "essaim": "villa", "nombre": n, "modele": "sonnet", "droits": "fichiers", "tours": 200, "ensemble": 6, "criteres": "it stands", "sieges": seats}
}

func seat(provider, model string, n int) map[string]any {
	return map[string]any{"provider": provider, "model": model, "count": n}
}

func TestSeats(t *testing.T) {
	w := seatWorld(t)
	for _, bad := range []map[string]any{seat("opencode", "opencode/none", 1), seat("opencode", "--auto", 1), seat("codex", "auto", 1), seat("bash", "x", 1), seat("claude", "gpt-x", 1), seat("codex", "gpt-x", -1), seat("codex", "gpt-x", 7)} {
		if c, _ := w.post("/office/essaims", seatLaunch(6, bad)); c != 422 {
			t.Error("accepted:", bad, c)
		}
	}
	if c, e := w.post("/office/essaims", seatLaunch(6, seat("codex", "gpt-x", 1), seat("opencode", "auto", 3), seat("claude", "opus", 1))); c != 204 {
		t.Fatal(c, e)
	}
	sw := w.s.st.Swarms[0]
	var got []string
	for _, p := range sw.Auto.Peers {
		got = append(got, p.Provider+" "+p.Model)
	}
	// The automatic choice takes the most recent first, never the one too small.
	want := []string{"codex gpt-x", "opencode opencode/deepseek-new", "opencode opencode/old", "opencode opencode/deepseek-new", "claude opus", "claude sonnet"}
	if !slices.Equal(got, want) {
		t.Fatal(got)
	}
	if l := sw.Auto.Peers[1].look(); l != "deepseek" {
		t.Error("look", l)
	}
	// Each turn says what runs it.
	sw.Auto.Understood = "a villa"
	turns := map[string]Turn{}
	for range 6 {
		run := ""
		for sid := range turns {
			run += `,"` + sid + `"`
		}
		for _, x := range w.ask(`{"libres":1,"en_cours":[` + strings.TrimPrefix(run, ",") + `]}`).Turns {
			turns[x.SID] = x
		}
	}
	for _, p := range sw.Auto.Peers {
		if x := turns[p.SID]; x.Provider != p.Provider || x.Model != p.Model {
			t.Errorf("%s: %+v", p.Name, x)
		}
	}
	// Hired later, on another model.
	c, e := w.post("/office/essaims/villa/effectif", map[string]any{"roster": sw.staffing().Roster, "hire": 1, "seat": seat("opencode", "opencode/old", 0)})
	if p := sw.Auto.Peers[len(sw.Auto.Peers)-1]; c != 204 || len(sw.Auto.Peers) != 7 || p.Model != "opencode/old" || p.Provider != "opencode" {
		t.Error(c, e, p)
	}
}

// A provider without usage left does not hold the others.
func TestSeatsRest(t *testing.T) {
	w := seatWorld(t)
	if c, e := w.post("/office/essaims", seatLaunch(4, seat("codex", "gpt-x", 1), seat("opencode", "opencode/old", 1), seat("claude", "sonnet", 2))); c != 204 {
		t.Fatal(c, e)
	}
	sw := w.s.st.Swarms[0]
	a := sw.Auto
	a.Understood = "a villa"
	codex, claude := a.Peers[0], a.Peers[2]
	sw.Tasks = []*Task{{ID: 1, Text: "roof", By: codex.Key, ByName: codex.Name}}
	for range 4 {
		for _, x := range w.ask(`{"libres":1,"repos":["codex","opencode/old"]}`).Turns {
			if x.Provider != "claude" {
				t.Fatal("a turn without usage:", x.Name)
			}
		}
	}
	if !codex.Resting || claude.Resting || sw.Tasks[0].By != "" {
		t.Error("resting", codex.Resting, claude.Resting, sw.Tasks[0].By)
	}
	for _, p := range a.Peers[2:] {
		a.Tracks = append(a.Tracks, &Track{ID: len(a.Tracks) + 1, By: p.Key})
	}
	w.ask(`{"repos":["codex","opencode/old"]}`)
	if a.Opened.IsZero() {
		t.Error("the tracks wait for those who cannot write one")
	}
	// Nobody can go on: the swarm waits, nothing is decided meanwhile.
	if re := w.ask(`{"libres":1,"repos":["codex","opencode/old","claude"],"attente":"usage limit reached"}`); len(re.Turns) > 0 || a.Paused || codex.Resting || a.Why != "usage limit reached" {
		t.Error(re, a.Paused, a.Why)
	}
	w.ask(`{}`)
	if codex.Resting {
		t.Error("still resting")
	}
}

func TestSeatTranscript(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "s1.jsonl"), []byte(`{"type":"user","uuid":"a","timestamp":"2026-12-28T10:00:00Z","message":{"content":"turn"}}`+"\n"), 0o600)
	if l := (&feed{}).read(t.TempDir(), dir, "s1", "Alba"); len(l) != 1 || l[0].Kind != evWake || l[0].Who != "Alba" {
		t.Error(l)
	}
	if l := (&feed{}).read(t.TempDir(), "", "s1", "Alba"); len(l) != 0 {
		t.Error(l)
	}
}

// The office shows the members on Codex and OpenCode with their model.
func TestOnAir(t *testing.T) {
	w := seatWorld(t)
	if c, e := w.post("/office/essaims", seatLaunch(6, seat("codex", "gpt-x", 1), seat("opencode", "opencode/deepseek-new", 1), seat("opencode", "opencode/old", 1))); c != 204 {
		t.Fatal(c, e)
	}
	if l := w.s.OnAir(); len(l) != 0 {
		t.Fatal("before their turn", l)
	}
	a := w.s.st.Swarms[0].Auto
	a.Beat = w.s.now()
	for _, p := range a.Peers {
		p.Running = true
	}
	a.Peers[2].Doing = doTask
	l := w.s.OnAir()
	if len(l) != 3 { // Claude Code shows its own
		t.Fatal(l)
	}
	if l[0].Look() != "codex" || l[1].Look() != "deepseek" || l[2].Look() != "opencode" || l[0].State != claudestate.Thinking || l[2].State != claudestate.Working {
		t.Error(l)
	}
	if again := w.s.OnAir(); !again[0].Since.Equal(l[0].Since) {
		t.Error("since moves")
	}
	a.Beat = a.Beat.Add(-time.Hour)
	if l := w.s.OnAir(); len(l) != 0 {
		t.Error("dead engine", l)
	}
}
