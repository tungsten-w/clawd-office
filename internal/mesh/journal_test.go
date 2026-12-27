package mesh

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

func jview(t time.Time, online bool, agents ...claudestate.Agent) View {
	m := Machine{Name: "gallium", Title: "Gallium", Online: online, Agents: []Agent{}}
	for _, a := range agents {
		m.Agents = append(m.Agents, Agent{Agent: a})
	}
	return View{Time: t, Machines: []Machine{m}}
}

func kinds(es []Event) (out []string) {
	for _, e := range es {
		out = append(out, e.Kind)
	}
	return
}

func TestJournal(t *testing.T) {
	path := filepath.Join(t.TempDir(), "journal.jsonl")
	t0 := time.Date(2026, 12, 7, 9, 0, 0, 0, time.UTC)
	j := NewJournal(path, t0)
	a := claudestate.Agent{SessionID: "s1", Name: "a", State: "idle"}
	b := claudestate.Agent{SessionID: "s2", Name: "b", State: "working", Tool: "Bash"}

	j.Observe(jview(t0, true, a))                     // first view: nothing
	j.Observe(jview(t0.Add(time.Second), true, a, b)) // inside the start grace: nothing
	if n := len(j.Last(0)); n != 0 {
		t.Fatalf("events during start: %d", n)
	}
	at := t0.Add(time.Minute)
	a.State, a.Tool = "working", "Edit"
	j.Observe(jview(at, true, a, b)) // tool
	b.State, b.Tool = "idle", ""
	j.Observe(jview(at, true, a, b)) // idle
	j.Observe(jview(at, true, a))    // leave
	j.Observe(jview(at, false))      // offline, no "leave" for a
	j.Observe(jview(at, true, a))    // online, no "arrive" for a
	c := claudestate.Agent{SessionID: "s3", Name: "c", State: "idle"}
	j.Observe(jview(at, true, a, c)) // arrive
	want := []string{"tool", "idle", "leave", "offline", "online", "arrive"}
	got := kinds(j.Last(0))
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
	if e := j.Last(0)[2]; e.Agent == nil || e.Agent.Name != "b" {
		t.Fatalf("leave event: %+v", e)
	}

	back := NewJournal(path, at) // survives a restart
	if got := kinds(back.Last(2)); len(got) != 2 || got[0] != "online" || got[1] != "arrive" {
		t.Fatalf("reloaded: %v", got)
	}
}
