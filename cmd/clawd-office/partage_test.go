package main

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/office"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

const shareToken = "0123456789abcdef0123"

// sharedSwarm gives one sharer and its folder for each machine.
func sharedSwarm(t *testing.T, n int) (l []*sharer, dirs []string) {
	tok := filepath.Join(t.TempDir(), "talk.token")
	os.WriteFile(tok, []byte(shareToken), 0o600)
	s := office.New(func() mesh.View {
		return mesh.View{Machines: []mesh.Machine{{Name: "helium", Online: true, Self: true}}}
	}, nil, office.DefaultPath(tok))
	s.Launch = func(string) error { return nil }
	mux := http.NewServeMux()
	s.Register(mux, talk.Gate{TokenPath: tok})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	b, _ := json.Marshal(map[string]any{"but": "b", "essaim": "villa", "nombre": 2, "modele": "haiku", "droits": "fichiers", "tours": 30})
	req, _ := http.NewRequest("POST", srv.URL+"/office/essaims", strings.NewReader(string(b)))
	req.Header.Set(talk.Header, shareToken)
	if res, err := http.DefaultClient.Do(req); err != nil || res.StatusCode != 204 {
		t.Fatal(res, err)
	}
	for i := range n {
		d := t.TempDir()
		x, err := newSharer(srv.URL, shareToken, "villa", "id", fmt.Sprint("m", i), d, t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		l, dirs = append(l, x), append(dirs, d)
	}
	return
}

func put(t *testing.T, dir, name, text string) {
	t.Helper()
	p := filepath.Join(dir, name)
	os.MkdirAll(filepath.Dir(p), 0o755)
	if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func tree(dir string) map[string]string {
	out := map[string]string{}
	filepath.Walk(dir, func(p string, st os.FileInfo, err error) error {
		if err == nil && st.Mode().IsRegular() {
			b, _ := os.ReadFile(p)
			r, _ := filepath.Rel(dir, p)
			out[r] = string(b)
		}
		return nil
	})
	return out
}

func syncAll(t *testing.T, l ...*sharer) {
	t.Helper()
	for range 2 {
		for _, x := range l {
			if err := x.sync(context.Background(), 0, true); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestSharedFolder(t *testing.T) {
	l, d := sharedSwarm(t, 2)
	put(t, d[0], "docs/plan.md", "one")
	put(t, d[0], ".git/config", "mine")
	put(t, d[0], "node_modules/a/index.js", "mine")
	put(t, d[0], "sub/.claude/settings.json", "mine")
	os.WriteFile(filepath.Join(d[0], "run.sh"), []byte("#!"), 0o755)
	out := t.TempDir()
	put(t, out, "secret", "s")
	os.Symlink(filepath.Join(out, "secret"), filepath.Join(d[0], "link"))
	syncAll(t, l...)
	if got := tree(d[1]); len(got) != 2 || got["docs/plan.md"] != "one" {
		t.Fatal(got)
	}
	if st, _ := os.Stat(filepath.Join(d[1], "run.sh")); st.Mode()&0o100 == 0 {
		t.Error("no longer a program")
	}
	// Changed, removed, and removed here while it changed there.
	put(t, d[1], "docs/plan.md", "two")
	os.Remove(filepath.Join(d[1], "run.sh"))
	syncAll(t, l[1], l[0])
	if got := tree(d[0]); got["docs/plan.md"] != "two" || got["run.sh"] != "" {
		t.Fatal(got)
	}
	os.Remove(filepath.Join(d[0], "docs/plan.md"))
	put(t, d[1], "docs/plan.md", "three")
	syncAll(t, l[1], l[0])
	if got := tree(d[0]); got["docs/plan.md"] != "three" {
		t.Fatal(got)
	}
	// On both sides: nothing is lost.
	put(t, d[0], "docs/plan.md", "from 0")
	put(t, d[1], "docs/plan.md", "from 1")
	syncAll(t, l...)
	a, b := tree(d[0]), tree(d[1])
	if a["docs/plan.md"] != "from 0" || b["docs/plan.md"] != "from 0" || len(b) != 2 || len(a) != 5 { // three are private to the first
		t.Fatal(a, b)
	}
	kept := false
	for k, v := range b {
		kept = kept || strings.HasPrefix(k, "docs/plan (m1 ") && v == "from 1"
	}
	if !kept || len(l[1].faults()) != 1 || len(l[1].faults()) != 0 {
		t.Error(b)
	}
	// A folder that somebody emptied comes back: it is not an order to delete.
	for _, f := range []string{"docs", "run.sh"} {
		os.RemoveAll(filepath.Join(d[1], f))
	}
	syncAll(t, l[1], l[0])
	if len(tree(d[1])) != 2 || len(tree(d[0])) < 4 {
		t.Error(tree(d[0]), tree(d[1]))
	}
	// A link to elsewhere is never written through.
	os.Symlink(out, filepath.Join(d[1], "exit"))
	put(t, d[0], "exit/secret", "stolen")
	l[0].sync(context.Background(), 0, true)
	l[1].sync(context.Background(), 0, true)
	if b, _ := os.ReadFile(filepath.Join(out, "secret")); string(b) != "s" {
		t.Error("wrote outside of the folder")
	}
}

func TestSharedFolderWaitsForUnfinishedFiles(t *testing.T) {
	l, d := sharedSwarm(t, 2)
	put(t, d[0], "a", "half")
	l[0].sync(context.Background(), 1, false)
	l[1].sync(context.Background(), 0, true)
	if len(tree(d[1])) != 0 {
		t.Error("sent while it was written")
	}
	os.Chtimes(filepath.Join(d[0], "a"), time.Now(), time.Now().Add(-time.Minute))
	l[0].sync(context.Background(), 1, false)
	l[1].sync(context.Background(), 0, true)
	if tree(d[1])["a"] != "half" {
		t.Error("never sent")
	}
}

// Whatever three machines do, all end with the same files.
func TestSharedFolderConverges(t *testing.T) {
	for seed := range int64(6) {
		l, d := sharedSwarm(t, 3)
		r := rand.New(rand.NewSource(seed))
		for i := range 60 {
			m, name := r.Intn(3), fmt.Sprintf("d%d/f%d", r.Intn(2), r.Intn(4))
			switch r.Intn(4) {
			case 0:
				os.Remove(filepath.Join(d[m], name))
			case 1, 2:
				put(t, d[m], name, fmt.Sprint(seed, " ", i))
			default:
				if err := l[m].sync(context.Background(), 0, true); err != nil {
					t.Fatal(err)
				}
			}
		}
		syncAll(t, l...)
		a := fmt.Sprint(tree(d[0]))
		if b, c := fmt.Sprint(tree(d[1])), fmt.Sprint(tree(d[2])); a != b || b != c {
			t.Fatalf("seed %d\n%s\n%s\n%s", seed, a, b, c)
		}
	}
}
