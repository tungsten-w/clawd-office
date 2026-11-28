package config

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestExampleParsesAndResolves(t *testing.T) {
	_, file, _, _ := runtime.Caller(0)
	c, err := Load(filepath.Join(filepath.Dir(file), "..", "..", "examples", "agents.toml"))
	if err != nil {
		t.Fatal(err)
	}
	if c.Machine("neon").Name == "" {
		t.Fatal("neon machine label missing")
	}
	l := c.Agent("helium", "/home/u/acme-demo/core", "helium-1", "core")
	if l.Service != "acme-demo" {
		t.Fatalf("got %+v", l)
	}
}

func TestResolution(t *testing.T) {
	c := &Config{
		Machines: map[string]Label{"helium": {Name: "Helium", Service: "dev"}},
		Projects: []Project{
			{Path: "~/acme", Label: Label{Name: "Acme", Role: "core"}},
			{Path: "~/acme/api", Label: Label{Name: "API", Service: "acme-api"}},
			{Path: "/srv/x", Host: "neon", Label: Label{Name: "X"}},
		},
	}
	cases := []struct{ host, cwd, name, role, service string }{
		{"helium", "/home/u/acme", "Acme", "core", "dev"},
		{"helium", "/home/u/acme/api/v2", "API", "v2", "acme-api"},
		{"helium", "/home/u/acmeX", "s", "acmeX", "dev"},
		{"helium", "/srv/x", "s", "x", "dev"},
		{"neon", "/srv/x/y", "X", "y", ""},
		{"neon", "/root/acme", "Acme", "core", ""},
	}
	for _, k := range cases {
		l := c.Agent(k.host, k.cwd, "s", filepath.Base(k.cwd))
		if l.Name != k.name || l.Role != k.role || l.Service != k.service {
			t.Errorf("%s %s: got %+v", k.host, k.cwd, l)
		}
	}
}

func TestMissingFileIsEmpty(t *testing.T) {
	c, err := Load(filepath.Join(t.TempDir(), "nope.toml"))
	if err != nil || len(c.Projects) != 0 {
		t.Fatal(err)
	}
	bad := filepath.Join(t.TempDir(), "bad.toml")
	os.WriteFile(bad, []byte("[[projects]\n"), 0o644)
	if _, err := Load(bad); err == nil {
		t.Fatal("bad toml accepted")
	}
}

func TestBossLabel(t *testing.T) {
	c := &Config{Projects: []Project{{Path: "~/mailbot", Host: "neon", Label: Label{Name: "Mail Bot", Boss: true, Talk: "tmux attach -t boss"}}}}
	if l := c.Agent("neon", "/home/neon/mailbot", "mailbot-c0", "mailbot"); !l.Boss || l.Name != "Mail Bot" || l.Talk == "" {
		t.Fatalf("got %+v", l)
	}
	if l := c.Agent("neon", "/home/neon", "neon-21", "neon"); l.Boss {
		t.Fatalf("plain session marked boss: %+v", l)
	}
}
