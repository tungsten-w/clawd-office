package talk

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSendImages(t *testing.T) {
	ts, log := setup(t, tok)
	d := filepath.Dir(log)
	// This tmux shows one more [Image #n] after each paste of a path alone.
	fake := filepath.Join(d, "tmux")
	must(t, os.WriteFile(fake, []byte("#!/bin/sh\nL="+log+`
case "$3" in
load-buffer) printf 'load:' >> $L; cat >> $L; echo >> $L;;
send-keys) echo "key:$6" >> $L;;
capture-pane) grep -n '^load:/.*png$' $L | sed 's/^\([0-9]*\):.*/[Image #\1]/';;
list-panes) printf '%%7 76\n';;
esac
`), 0o755))
	up := func(name string) string {
		res, body := do(t, ts, "POST", "/talk/"+sid+"/upload?name="+name, tok, "data")
		var out struct{ Path string }
		if res.StatusCode != 200 || json.Unmarshal([]byte(body), &out) != nil {
			t.Fatal(res.Status, body)
		}
		return out.Path
	}
	a, b, doc := up("a.png"), up("b.png"), up("notes.txt")
	for _, c := range []struct{ text, want string }{
		{"look\n" + a + "\n" + b, "load:look\nload:" + a + "\nload:" + b + "\nkey:Enter\n"},
		{a, "load:" + a + "\nkey:Enter\n"},
		{"read\n" + doc, "load:read\n" + doc + "\nkey:Enter\n"},
		{"see\n/etc/x.png", "load:see\n/etc/x.png\nkey:Enter\n"},
		{"gone\n" + a + "x.png", "load:gone\n" + a + "x.png\nkey:Enter\n"},
	} {
		must(t, os.WriteFile(log, nil, 0o600))
		body, _ := json.Marshal(map[string]string{"text": c.text})
		if res, msg := do(t, ts, "POST", "/talk/"+sid+"/send", tok, string(body)); res.StatusCode != 204 {
			t.Fatal(res.Status, msg)
		}
		got, err := os.ReadFile(log)
		must(t, err)
		if string(got) != c.want {
			t.Errorf("%q gave:\n%s\nwant:\n%s", c.text, strings.TrimSpace(string(got)), c.want)
		}
	}
}
