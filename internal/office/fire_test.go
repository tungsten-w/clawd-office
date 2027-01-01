package office

import (
	"slices"
	"testing"
)

// The user fires a member that hangs in the middle of its turn.
func TestFireStuckMember(t *testing.T) {
	f := launched(t, 4, 0, 100, nil)
	f.open()
	f.as(f.sids[0], "essaim_objecter", `{"texte":"no","piste":2,"critere":1}`, 200) // aims at 1
	f.sw.push(&Request{Tasks: []NewTask{{Text: "roof"}}})
	f.sw.Tasks[0].By, f.sw.Tasks[0].ByName = f.key(1), f.peer(1).Name
	sid, key := f.sids[1], f.key(1)
	fire := func(key string) int {
		c, _ := f.post("/office/virer", map[string]any{"cle": key})
		return c
	}
	if c := fire(key); c != 200 {
		t.Fatal(c)
	}
	if o := f.obj(1); o.Turn != "" || o.State != stNoAnswer {
		t.Errorf("the swarm waits for it: %+v", o)
	}
	if f.sw.Tasks[0].By != "" || f.sw.Members[key] != "" || len(f.sw.Auto.Peers) != 3 || len(f.sw.Auto.Former) != 1 || f.sw.Auto.Former[0].Fired.IsZero() {
		t.Error("still there")
	}
	re := f.ask(`{"libres":9,"en_cours":["` + sid + `"]}`)
	if !slices.Equal(re.Drop, []string{sid}) || slices.ContainsFunc(re.Turns, func(x Turn) bool { return x.SID == sid }) {
		t.Errorf("%+v", re)
	}
	f.ask(`{"finis":[{"sid":"` + sid + `","erreur":"killed"}]}`)
	if f.sw.Auto.Fails != 0 {
		t.Error("its end counts as a failure")
	}
	if re := f.ask(`{"libres":0,"en_cours":["` + f.sids[0] + `"]}`); len(re.Drop) != 0 {
		t.Error("a member is dropped")
	}
	fire(f.key(2))
	if c := fire(f.key(0)); c != 409 || len(f.sw.Auto.Peers) != 2 {
		t.Error("fewer than two", c)
	}
	if out, err := f.s.fireAgent("helium/somebody"); err != nil || !out.Session || out.Swarm != "" {
		t.Error(out, err)
	}
}
