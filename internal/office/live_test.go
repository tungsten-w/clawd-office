package office

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

func TestLive(t *testing.T) {
	w := newWorld(t, "ada")
	view := w.s.View
	w.s.View = func() mesh.View { v := view(); v.Machines[0].Self = true; return v }
	w.s.Launch = func(string) error { return nil }
	w.s.Claude = t.TempDir()
	w.post("/office/essaims", map[string]any{"but": "b", "essaim": "villa", "nombre": 3, "modele": "haiku", "droits": "fichiers", "tours": 30, "ensemble": 1})
	sw := w.s.st.Swarms[0]
	p := sw.Auto.Peers
	d := filepath.Join(w.s.Claude, "projects", "x")
	os.MkdirAll(d, 0o755)
	n := 0
	write := func(sid, typ, content string) {
		n++
		f, _ := os.OpenFile(filepath.Join(d, sid+".jsonl"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
		defer f.Close()
		fmt.Fprintf(f, `{"type":"%s","uuid":"u%d","timestamp":"%s","message":{"content":%s}}`+"\n", typ, n, time.Now().UTC().Format(time.RFC3339Nano), content)
	}
	srv := httptest.NewServer(w.mux)
	defer srv.CloseClientConnections()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	r, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/office/essaims/villa/direct", nil)
	if res, err := http.DefaultClient.Do(r); err != nil || res.StatusCode != 401 {
		t.Error("open to anybody", err)
	}
	r.Header.Set(talk.Header, token)
	res, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	in := bufio.NewScanner(res.Body)
	// next returns the events of the next "suite".
	next := func() (out []Event) {
		for in.Scan() {
			if in.Text() == "event: suite" && in.Scan() {
				json.Unmarshal([]byte(strings.TrimPrefix(in.Text(), "data: ")), &out)
				return
			}
		}
		t.Fatalf("cut: %+v", w.s.history(sw))
		return
	}
	if e := next(); len(e) != 0 {
		t.Error(e)
	}
	collect := func(k int) (s string) {
		for i := 0; i < k; {
			for _, e := range next() {
				s += fmt.Sprintf("%s %s %s %d %v|", e.Kind, e.Who, e.Text, e.N, e.Yes)
				i++
			}
		}
		return
	}
	write(p[0].SID, "user", `"First turn"`)
	write(p[0].SID, "assistant", `[{"type":"thinking","thinking":"Je compare."},{"type":"tool_use","id":"1","name":"Read","input":{"file_path":"/a/b/plan.md"}}]`)
	if s := collect(3); s != "reveil Alba  0 false|reflechit Alba Je compare. 0 false|outil Alba reads plan.md 0 false|" {
		t.Error(s)
	}
	w.as(p[0].SID, "dire", `{"a":"essaim:villa","texte":"non","ton":"objection","envers":"Chloé"}`, 200)
	if s := collect(1); s != "dit Alba non 0 false|" {
		t.Error(s)
	}
	w.as(p[0].SID, "essaim_proposer", `{"texte":"plan","taches":[{"texte":"x"}]}`, 200)
	collect(1)
	// Against, then for: both show, once each, and the refused one does not.
	vote := func(id, more, res string) {
		write(p[1].SID, "assistant", `[{"type":"tool_use","id":"`+id+`","name":"mcp__clawd-office__essaim_voter","input":{"proposition":1,`+more+`}}]`)
		write(p[1].SID, "user", `[{"type":"tool_result","tool_use_id":"`+id+`"`+res+`,"content":"x"}]`)
	}
	w.as(p[1].SID, "essaim_voter", `{"proposition":1,"pour":false,"texte":"cher"}`, 200)
	if s := collect(1); s != "vote Basile cher 1 false|" {
		t.Error(s)
	}
	vote("2", `"pour":false,"texte":"cher"`, "")
	vote("3", `"pour":true`, `,"is_error":true`)
	time.Sleep(5 * time.Millisecond)
	w.now = time.Now()
	w.as(p[1].SID, "essaim_voter", `{"proposition":1,"pour":true}`, 200)
	if s := collect(1); s != "vote Basile  1 true|" {
		t.Error(s)
	}
	w.now = time.Now()
	w.as(p[2].SID, "essaim_voter", `{"proposition":1,"pour":true}`, 200)
	if s := collect(2); s != "vote Chloé  1 true|issue  adoptée 1 true|" {
		t.Error(s)
	}
	vote("4", `"pour":true`, "")
	votes := 0
	for _, e := range w.s.history(sw) {
		if e.Kind == evVote {
			votes++
		}
	}
	if votes != 3 {
		t.Error(votes, "votes")
	}
	h := w.s.history(sw)
	if l := h[len(h)-1]; l.Kind != evSettle {
		t.Errorf("the result comes last: %+v", h)
	}
	w.as(p[2].SID, "penser", `{"texte":"je doute","humeur":"inquiet"}`, 200)
	w.as(p[2].SID, "penser", `{"texte":" "}`, 422)
}
