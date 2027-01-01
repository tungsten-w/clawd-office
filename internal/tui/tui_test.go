package tui

import (
	"errors"
	"strings"
	"testing"
	"time"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/ansi"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/client"
	"github.com/tungsten-w/clawd-office/internal/config"
	"github.com/tungsten-w/clawd-office/internal/sprites"
)

func model(width int) *Model {
	rooms := []*Room{{Key: "a", Machine: "helium", IP: "100.1.1.1"}, {Key: "b", Machine: "neon", IP: "100.1.1.2"}}
	cfg := &config.Config{Machines: map[string]config.Label{"helium": {Name: "Helium", Service: "acme-dev"}}}
	m := New(rooms, cfg, sprites.TrueColor, false)
	m.Update(tea.WindowSizeMsg{Width: width, Height: 60})
	return m
}

func snap(states ...claudestate.State) claudestate.Snapshot {
	s := claudestate.Snapshot{Host: "helium"}
	for i, st := range states {
		s.Agents = append(s.Agents, claudestate.Agent{SessionID: string(rune('a' + i)), Name: "s" + string(rune('a'+i)), Project: "acme", Cwd: "/home/x/acme", State: st, Tool: "Edit", File: "/x/main.go"})
	}
	return s
}

func TestViewLayoutWidths(t *testing.T) {
	for _, w := range []int{40, 80, 132} {
		m := model(w)
		m.Update(UpdateMsg{Key: "a", Update: client.Update{Snapshot: snap(claudestate.Working, claudestate.Waiting, claudestate.Idle, claudestate.Error)}})
		m.Update(UpdateMsg{Key: "b", Update: client.Update{Err: errors.New("refused")}})
		v := m.View()
		for i, l := range strings.Split(v, "\n") {
			if lw := ansi.StringWidth(l); lw > w {
				t.Fatalf("width %d: line %d is %d wide: %q", w, i, lw, ansi.Strip(l))
			}
		}
		plain := ansi.Strip(v)
		wants := []string{"Helium", "working", "needs input", "main.go"}
		if w >= 80 {
			wants = append(wants, "error", "offline: neon", "acme-dev")
		}
		for _, want := range wants {
			if !strings.Contains(plain, want) {
				t.Fatalf("width %d: %q missing in\n%s", w, want, plain)
			}
		}
	}
}

func TestAnimationRestartsOnStateChange(t *testing.T) {
	m := model(100)
	m.now = time.Unix(1000, 0)
	m.Update(UpdateMsg{Key: "a", Update: client.Update{Snapshot: snap(claudestate.Idle)}})
	k := animKey{"a", "a"}
	if !m.anim[k].since.Equal(m.now) {
		t.Fatal("since not set")
	}
	m.now = time.Unix(1010, 0)
	m.Update(UpdateMsg{Key: "a", Update: client.Update{Snapshot: snap(claudestate.Idle)}})
	if m.anim[k].since.Unix() != 1000 {
		t.Fatal("restarted without change")
	}
	m.Update(UpdateMsg{Key: "a", Update: client.Update{Snapshot: snap(claudestate.Working)}})
	if m.anim[k].since.Unix() != 1010 || m.anim[k].state != claudestate.Working {
		t.Fatal("not restarted on change")
	}
}

func TestDetailAndAge(t *testing.T) {
	now := time.Now()
	if d := Detail(claudestate.Agent{State: claudestate.Working, Tool: "Edit", File: "/a/b.go"}, now); d != "Edit b.go" {
		t.Fatal(d)
	}
	if d := Detail(claudestate.Agent{State: claudestate.Idle, Limited: true, Since: now}, now); d != "se bave dessus" {
		t.Errorf("Detail at the limit = %q", d)
	}
	if d := Detail(claudestate.Agent{State: claudestate.Sleeping, Since: now.Add(-3 * time.Hour)}, now); d != "depuis 3h" {
		t.Fatal(d)
	}
	if Age(50*time.Hour) != "2j" {
		t.Fatal(Age(50 * time.Hour))
	}
}
