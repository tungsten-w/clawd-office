package claudestate

import (
	"bufio"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

// /proc/locks uses hex major:minor and a decimal inode. The device is
// essential: different filesystems can have the same inode numbers.
func lockKey(info fs.FileInfo) string {
	st := info.Sys().(*syscall.Stat_t)
	return fmt.Sprintf("%02x:%02x:%d", unix.Major(st.Dev), unix.Minor(st.Dev), st.Ino)
}

func codexLockedPaths(o Options, root string) map[int][]string {
	paths := make(map[int][]string)
	f, err := os.Open(filepath.Join(o.ProcDir, "locks"))
	if err != nil {
		return paths
	}
	defer f.Close()
	owners := map[string]int{}
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) != 8 || fields[1] != "FLOCK" || fields[3] != "WRITE" {
			continue
		}
		pid, err := strconv.Atoi(fields[4])
		if err == nil && pid > 0 {
			owners[fields[5]] = pid
		}
	}
	if len(owners) == 0 {
		return paths
	}
	// Stale .lock files persist after exit. Only accept one held by a
	// process this instant, and pair it with the matching rollout UUID.
	ids := map[string]int{}
	locks, _ := os.ReadDir(filepath.Join(o.CodexDir, "thread-writer-locks"))
	for _, entry := range locks {
		id, ok := strings.CutSuffix(entry.Name(), ".lock")
		if !ok || len(id) != 36 {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		if pid := owners[lockKey(info)]; pid > 0 {
			ids[id] = pid
		}
	}
	if len(ids) == 0 {
		return paths
	}
	filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || !d.Type().IsRegular() {
			return nil
		}
		m := rolloutName.FindStringSubmatch(d.Name())
		if m != nil && ids[m[1]] != 0 {
			pid := ids[m[1]]
			paths[pid] = append(paths[pid], path)
		}
		return nil
	})
	return paths
}
