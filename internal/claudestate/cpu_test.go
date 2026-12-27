package claudestate

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCPUUsage(t *testing.T) {
	dir := t.TempDir()
	write := func(line string) {
		if err := os.WriteFile(filepath.Join(dir, "stat"), []byte(line+"\ncpu0 1 2 3 4\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	c := cpuSampler{busy: map[string]uint64{}, total: map[string]uint64{}}
	write("cpu  100 0 100 700 100 0 0 0 0 0")
	if v := c.usage(dir); v != nil {
		t.Fatalf("first sample: got %d, want nil", *v)
	}
	// +900 busy (user/system), +100 idle: 90 %.
	write("cpu  600 0 500 800 100 0 0 0 0 0")
	if v := c.usage(dir); v == nil || *v != 90 {
		t.Fatalf("got %v, want 90", v)
	}
	if v := c.usage(t.TempDir()); v != nil {
		t.Fatalf("missing /proc/stat: got %d, want nil", *v)
	}
}
