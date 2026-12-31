package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/tungsten-w/clawd-office/internal/office"
)

func TestReadModels(t *testing.T) {
	l, err := readModels([]byte(`{"data":[
		{"id":"a","providerID":"opencode","type":"chat","name":"A","enabled":true,"capabilities":{"tools":true},"cost":[{"input":0,"output":0}],"limit":{"context":9},"time":{"released":5}},
		{"id":"b","providerID":"acme","name":"B","capabilities":{"tools":true},"cost":[{"input":1,"output":2}]},
		{"id":"mute","providerID":"acme","capabilities":{"tools":false}},
		{"id":"off","providerID":"acme","enabled":false,"capabilities":{"tools":true}},
		{"id":"pic","providerID":"acme","type":"image","capabilities":{"tools":true}}]}`))
	if err != nil || len(l) != 2 || l[0] != (office.SeatModel{Provider: "opencode", ID: "opencode/a", Name: "A", Free: true, Context: 9, Released: 5}) || l[1].ID != "acme/b" || l[1].Free {
		t.Errorf("%v %+v", err, l)
	}
}

func TestReadCodexModels(t *testing.T) {
	l, err := readCodexModels([]byte(`{"models":[{"slug":"gpt-x","display_name":"GPT X","visibility":"list","context_window":9},{"slug":"review","visibility":"hide"}]}`))
	if err != nil || len(l) != 1 || l[0] != (office.SeatModel{Provider: "codex", ID: "gpt-x", Name: "GPT X", Context: 9}) {
		t.Error(err, l)
	}
}

func says(ids ...string) func() ([]office.SeatModel, error) {
	return func() (l []office.SeatModel, _ error) {
		for _, id := range ids {
			l = append(l, office.SeatModel{ID: id})
		}
		return
	}
}

func fails() ([]office.SeatModel, error) { return nil, errors.New("503") }

func ids(l []office.SeatModel) (s string) {
	for _, m := range l {
		s += m.ID + " "
	}
	return
}

// The clock of synctest is false: the waits below take no time.
func TestCatalogFromDisk(t *testing.T) {
	path := filepath.Join(t.TempDir(), "new", "models.json")
	synctest.Test(t, func(t *testing.T) {
		if s := ids(newSeatCatalog(path, says("a"), says("b")).get()); s != "a b " {
			t.Error(s)
		}
		synctest.Wait() // for the file
		if st, err := os.Stat(path); err != nil || st.Mode().Perm() != 0o600 {
			t.Error(st, err)
		}

		// After a restart: the old list at once, the CLIs once behind it.
		var asked atomic.Int32
		c := newSeatCatalog(path, func() ([]office.SeatModel, error) {
			asked.Add(1)
			time.Sleep(50 * time.Second)
			return says("new")()
		}, says()) // OpenCode was removed
		start := time.Now()
		for range 5 {
			if s := ids(c.get()); !strings.HasPrefix(s, "a ") {
				t.Error(s)
			}
		}
		if d := time.Since(start); d != 0 {
			t.Error("waited", d)
		}
		time.Sleep(51 * time.Second)
		if s := ids(c.get()); s != "new " || asked.Load() != 1 {
			t.Error(s, asked.Load())
		}
		time.Sleep(modelsFresh)
		c.get()
		synctest.Wait()
		if asked.Load() != 2 {
			t.Error("not asked again", asked.Load())
		}
		time.Sleep(time.Minute)
		synctest.Wait()

		// No model is an answer too: nobody waits for it after a restart.
		c, start = newSeatCatalog(path, fails, fails), time.Now()
		if s := ids(c.get()); s != "new " || time.Since(start) != 0 {
			t.Error(s, time.Since(start))
		}
		time.Sleep(time.Minute)
		if s := ids(c.get()); s != "new " { // the failure kept the list
			t.Error(s)
		}
		time.Sleep(time.Minute)
	})
}

func TestCatalogWaits(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var asked atomic.Int32
		c := newSeatCatalog(filepath.Join(t.TempDir(), "models.json"), func() ([]office.SeatModel, error) {
			time.Sleep(time.Minute)
			return says("slow")()
		}, func() ([]office.SeatModel, error) {
			if asked.Add(1) < 3 {
				return fails()
			}
			return says("b")()
		})
		start := time.Now()
		if s := ids(c.get()); s != "b " || time.Since(start) != modelsWait || asked.Load() != 3 {
			t.Error(s, time.Since(start), asked.Load())
		}
		time.Sleep(time.Minute)
		if s := ids(c.get()); s != "slow b " {
			t.Error(s)
		}
	})
}

func TestCatalogGivesUp(t *testing.T) {
	path := filepath.Join(t.TempDir(), "models.json")
	os.WriteFile(path, []byte("{broken"), 0o600)
	synctest.Test(t, func(t *testing.T) {
		var asked atomic.Int32
		c := newSeatCatalog(path, func() ([]office.SeatModel, error) { asked.Add(1); return fails() }, says("b"))
		start := time.Now()
		if s := ids(c.get()); s != "b " || time.Since(start) >= modelsWait || asked.Load() != 4 {
			t.Error(s, time.Since(start), asked.Load())
		}
	})
}

func TestModelsInError(t *testing.T) {
	b := []byte(`{"error":"starting"}`)
	if _, err := readModels(b); err == nil {
		t.Error("opencode: an error is not an empty list")
	}
	if _, err := readCodexModels(b); err == nil {
		t.Error("codex: an error is not an empty list")
	}
}

func events(t *testing.T, e *engine, sid string) (out []string) {
	b, _ := os.ReadFile(filepath.Join(e.seats, sid+".jsonl"))
	for _, l := range strings.Split(strings.TrimSpace(string(b)), "\n") {
		var r struct {
			Message struct{ Content any }
		}
		if err := json.Unmarshal([]byte(l), &r); err != nil {
			t.Fatal(err)
		}
		c, _ := json.Marshal(r.Message.Content)
		out = append(out, string(c))
	}
	return
}

func TestCodexLines(t *testing.T) {
	e := &engine{seats: t.TempDir()}
	d, x, thread, done := e.diary("s"), office.Ended{}, "", false
	out := &lines{f: func(l []byte) {
		id, end := codexLine(l, d, &x)
		thread += id
		done = done || end
	}}
	log := `{"type":"thread.started","thread_id":"T"}
{"type":"error","message":"Reconnecting... 1/5"}
{"type":"item.completed","item":{"id":"item_1","type":"mcp_tool_call","server":"clawd-office","tool":"penser","arguments":{"texte":"hello"},"result":{"content":[{"type":"text","text":"ok"}]},"error":null,"status":"completed"}}
{"type":"item.completed","item":{"id":"item_3","type":"command_execution","command":"ls","aggregated_output":"no","exit_code":1,"status":"failed"}}
{"type":"item.completed","item":{"id":"item_5","type":"file_change","changes":[{"path":"/v/p.txt","kind":"add"}],"status":"completed"}}
{"type":"item.completed","item":{"id":"item_7","type":"agent_message","text":"all done"}}
{"type":"turn.completed","usage":{}}
`
	for i := 0; i < len(log); i += 50 { // cut anywhere, as a pipe does
		out.Write([]byte(log[i:min(i+50, len(log))]))
	}
	d.close()
	if thread != "T" || !done || x.Error != "" {
		t.Error(thread, done, x)
	}
	all := strings.Join(events(t, e, "s"), "\n")
	for _, p := range []string{`"mcp__clawd-office__penser"`, `"Bash"`, `"is_error":true`, `"file_path":"/v/p.txt"`, `"all done"`} {
		if !strings.Contains(all, p) {
			t.Errorf("no %s in %s", p, all)
		}
	}
	x = office.Ended{}
	codexLine([]byte(`{"type":"turn.failed","error":{"message":"You've hit your usage limit. try again at 4:18 PM."}}`), d, &x)
	if x = result(x, "codex", false, "", nil); !x.Limit {
		t.Error(x)
	}
}

func TestCodexArgs(t *testing.T) {
	a := codexArgs("gpt-x", "fichiers", "/bin/me", "a \"rule\"\nline", "T", map[string]string{"B": "2", "A": "1"})
	s := strings.Join(a, " ")
	if !strings.Contains(s, `developer_instructions="a \"rule\"\nline"`) || !strings.Contains(s, `env={A="1",B="2"}`) || !strings.Contains(s, "--sandbox workspace-write") || !strings.HasSuffix(s, "resume T -") {
		t.Error(s)
	}
	if a := codexArgs("gpt-x", "auto", "/bin/me", "", "", nil); !slices.Contains(a, "--approve-for-me") || slices.Contains(a, "resume") {
		t.Error(a)
	}
}

func TestOpenCodeLines(t *testing.T) {
	now := time.Now()
	e := &engine{seats: t.TempDir()}
	d, x := e.diary("s"), office.Ended{}
	feed := func(l string) bool { return openCodeLine([]byte(l), d, &x, now) }
	feed(`{"type":"tool_use","part":{"id":"c0","tool":"clawd-office_essaim_voter","state":{"status":"completed","input":{"proposition":1},"output":"ok"}}}`)
	feed(`{"type":"tool_use","part":{"id":"c1","tool":"write","state":{"status":"error","input":{"path":"w.txt"},"error":"denied"}}}`)
	if feed(`{"type":"step_finish","part":{"reason":"tool-calls","cost":0.25}}`) || !feed(`{"type":"step_finish","part":{"reason":"stop","cost":0.5}}`) || x.Cost != 0.75 {
		t.Error(x)
	}
	d.close()
	all := strings.Join(events(t, e, "s"), "\n")
	for _, p := range []string{`"mcp__clawd-office__essaim_voter"`, `"file_path":"w.txt"`, `"is_error":true`} {
		if !strings.Contains(all, p) {
			t.Errorf("no %s in %s", p, all)
		}
	}
	feed(`{"type":"error","error":{"type":"provider.free-limit","message":"Free usage limit reached.","retryAfterMs":3600000}}`)
	if !x.Limit || !x.Until.Equal(now.Add(time.Hour)) {
		t.Error(x)
	}
}

func TestOpenCodeConfig(t *testing.T) {
	for rights, shell := range map[string]bool{"fichiers": false, "auto": true} {
		var c struct {
			Agents map[string]struct{ Permissions []rule }
		}
		if err := json.Unmarshal([]byte(openCodeConfig(rights, "/bin/me", "rules", nil)), &c); err != nil {
			t.Fatal(err)
		}
		p := c.Agents["member"].Permissions
		if p[0] != (rule{"*", "*", "deny"}) || slices.Contains(p, rule{"shell", "*", "allow"}) != shell {
			t.Error(rights, p)
		}
	}
}

func TestResting(t *testing.T) {
	now := time.Now()
	rest := map[string]time.Time{"codex": now.Add(time.Hour), "claude": now.Add(-time.Second)}
	if k, why := resting(rest, now); !slices.Equal(k, []string{"codex"}) || !strings.Contains(why, "codex") || len(rest) != 1 {
		t.Error(k, why, rest)
	}
	if k, why := resting(map[string]time.Time{}, now); k != nil || why != "" {
		t.Error(k, why)
	}
}

// The members that just started count before their memory shows.
func TestRoomFor(t *testing.T) {
	n := 0
	for roomFor(4000, n) {
		n++
	}
	if n != 12 || roomFor(needFree, 0) {
		t.Error(n)
	}
}
