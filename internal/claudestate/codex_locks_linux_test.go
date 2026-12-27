package claudestate

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCodexWriterLocks(t *testing.T) {
	home := t.TempDir()
	o := Options{ProcDir: home, CodexDir: home}
	root := filepath.Join(home, "sessions")
	dir := filepath.Join(home, "thread-writer-locks")
	must(t, os.MkdirAll(dir, 0700))
	must(t, os.MkdirAll(root, 0700))
	const id = "01a27686-8fef-7ca1-9544-77902ebd608f"
	lock := filepath.Join(dir, id+".lock")
	path := filepath.Join(root, "rollout-2026-12-14T16-47-39-"+id+".jsonl")
	must(t, os.WriteFile(lock, nil, 0600))
	must(t, os.WriteFile(path, nil, 0600))
	info, err := os.Stat(lock)
	must(t, err)
	table := filepath.Join(home, "locks")
	must(t, os.WriteFile(table, []byte("1: FLOCK ADVISORY WRITE 44 "+lockKey(info)+" 0 EOF\n"), 0600))
	if p := codexLockedPaths(o, root)[44]; len(p) != 1 || p[0] != path {
		t.Fatal(p)
	}
	must(t, os.WriteFile(table, nil, 0600))
	if len(codexLockedPaths(o, root)) != 0 {
		t.Fatal("unlocked session still visible")
	}
}
