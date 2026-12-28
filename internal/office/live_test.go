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
	w.post("/office/essaims", map[string]any{"but": "b", "essaim": "villa", "nombre": 4, "modele": "haiku", "droits": "fichiers", "tours": 30, "ensemble": 1})
	sw := w.s.st.Swarms[0]
	sw.Auto.Debate = 0 // no framing to go through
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
	w.as(p[1].SID, "essaim_voter", `{"proposition":1,"pour":true,"texte":"convaincu"}`, 200)
	// The end of the objection comes with it, not a copy of it as a message.
	if s := collect(3); !strings.Contains(s, "vote Basile convaincu 1 true|") || !strings.Contains(s, "clos Basile retiree 1 false|") || strings.Contains(s, "dit ") {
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

// The debate as the page gets it: nothing through the seal, then every
// objection with its replies, and the verdict only once the end is adopted.
func TestLiveDebate(t *testing.T) {
	f := launched(t, 3, 1, 100, nil)
	tick := func() { f.now = f.now.Add(time.Second) }
	show := func() (string, map[string]any) {
		var out strings.Builder
		for _, e := range f.s.history(f.sw) {
			fmt.Fprintf(&out, "%s %s %s>%s %s %s %s|", e.ID, e.Kind, e.Who, e.To, e.Title, e.Position, e.Change)
		}
		b, err := json.Marshal(f.s.picture(f.sw))
		if err != nil {
			t.Fatal(err)
		}
		var st map[string]any
		json.Unmarshal(b, &st)
		out.Write(b)
		return out.String(), st
	}
	has := func(s string, want ...string) {
		t.Helper()
		at := 0
		for _, x := range want { // in this order
			i := strings.Index(s[at:], x)
			if i < 0 {
				t.Fatalf("no %q (or not in order) in\n%s", x, s)
			}
			at += i
		}
	}
	tick()
	f.as(f.sids[0], "essaim_cadrer", `{"compris":"une villa fraîche","criteres":["fraîche","sobre","belle"]}`, 200)
	for i, sid := range f.sids {
		if i == 2 {
			s, st := show()
			has(s, "k.1 cadre Alba", "r.1.s piste Alba", "r.2.s piste Basile")
			if strings.Contains(s, "secret") || st["scelle"] != true || len(st["pistes"].([]any)) != 2 {
				t.Errorf("seen through the seal: %s", s)
			}
		}
		tick()
		f.as(sid, "essaim_piste", fmt.Sprintf(`{"titre":"secret %d","texte":"secret"}`, i+1), 200)
	}
	tick()
	f.as(f.sids[1], "essaim_objecter", `{"texte":"trop cher","piste":1,"critere":2}`, 200)
	s, st := show()
	has(s, "ouvre ouvre", "r.1.0 piste Alba> secret 1", "o.1 objecte Basile>Alba")
	if strings.Contains(s, "o.1.f") || st["objections"].(map[string]any)["ouvertes"] != 1.0 {
		t.Error("not settled yet:", s)
	}
	tick()
	f.as(f.sids[0], "essaim_repondre", `{"objection":1,"position":"concede","texte":"oui","change":"sans piscine"}`, 200)
	tick()
	f.as(f.sids[0], "essaim_proposer", `{"texte":"sans piscine","piste":1,"taches":[{"texte":"plans"}]}`, 200)
	tick()
	f.as(f.sids[2], "essaim_voter", `{"proposition":1,"pour":false,"texte":"laid","critere":3}`, 200)
	tick()
	f.as(f.sids[1], "essaim_voter", `{"proposition":1,"pour":true}`, 200)
	f.as(f.sids[0], "essaim_repondre", `{"objection":2,"position":"refute","texte":"non"}`, 200)
	s, st = show()
	has(s, "o.1.1 replique Alba>Basile  concede sans piscine", "o.1.f.", "p.1 propose", "o.2.1 replique Alba>Chloé  refute", "o.2.f.")
	if strings.Contains(s, "o.2 objecte") || strings.Contains(s, " dit ") {
		t.Error("told twice:", s)
	}
	if st["verdict"] != nil || st["boucle"] != 2.0 || fmt.Sprint(st["besoins"]) != "map[1:[2 3]]" {
		t.Errorf("%v %v %v", st["verdict"], st["boucle"], st["besoins"])
	}
	f.as(f.sids[0], "essaim_prendre", `{}`, 200)
	f.as(f.sids[0], "essaim_finir", `{"resultat":"plans.md"}`, 200)
	f.as(f.sids[0], "essaim_proposer", `{"texte":"ouvrez plans.md","fin":true,"bilan":[{"critere":1,"etat":"atteint","preuve":"a"},{"critere":2,"etat":"partiel","preuve":"b"},{"critere":3,"etat":"non","preuve":"c"}]}`, 200)
	for _, sid := range f.sids[1:] {
		f.as(sid, "essaim_voter", `{"proposition":2,"pour":true}`, 200)
	}
	_, st = show()
	v, _ := st["verdict"].(map[string]any)
	if v == nil || v["reponse"] != "ouvrez plans.md" || v["piste"] != 1.0 || v["apres"] != 2.0 || len(v["bilan"].([]any)) != 3 ||
		fmt.Sprint(v["bascules"]) != "[map[change:sans piscine n:1 q:Alba]]" || !strings.Contains(fmt.Sprint(v["conteste"]), "x:laid") {
		t.Errorf("%+v", v)
	}
}
