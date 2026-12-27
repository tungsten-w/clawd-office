package claudestate

import (
	"bufio"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
)

// cpuSampler turns the cumulative counters of /proc/stat into a usage
// percentage between two successive scans.
type cpuSampler struct {
	mu          sync.Mutex
	busy, total map[string]uint64 // previous sample, per /proc directory
}

var cpu = cpuSampler{busy: map[string]uint64{}, total: map[string]uint64{}}

// usage returns the CPU use of the whole host since the previous call, in
// percent rounded to steps of 5 (so that small jitter does not count as a
// change), or nil on the first call or when /proc/stat cannot be read.
func (c *cpuSampler) usage(procDir string) *int {
	busy, total, ok := readCPU(procDir)
	if !ok {
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	pb, pt := c.busy[procDir], c.total[procDir]
	c.busy[procDir], c.total[procDir] = busy, total
	if pt == 0 || total <= pt || busy < pb {
		return nil
	}
	pct := float64(busy-pb) * 100 / float64(total-pt)
	v := int(pct/5+0.5) * 5
	return &v
}

// readCPU reads the aggregate "cpu" line: busy = total - idle - iowait.
func readCPU(procDir string) (busy, total uint64, ok bool) {
	f, err := os.Open(filepath.Join(procDir, "stat"))
	if err != nil {
		return 0, 0, false
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	if !sc.Scan() {
		return 0, 0, false
	}
	fields := strings.Fields(sc.Text())
	if len(fields) < 5 || fields[0] != "cpu" {
		return 0, 0, false
	}
	var idle uint64
	for i, s := range fields[1:] {
		if i >= 8 { // guest and guest_nice are already counted in user/nice
			break
		}
		n, err := strconv.ParseUint(s, 10, 64)
		if err != nil {
			return 0, 0, false
		}
		total += n
		if i == 3 || i == 4 { // idle, iowait
			idle += n
		}
	}
	return total - idle, total, true
}
