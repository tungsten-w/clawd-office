package account

import (
	"os"
	"path/filepath"
	"syscall"
	"time"
)

// locks holds the lock of the logins (shared with the Noctalia plugin) and
// the ones of Claude Code itself.
type locks struct {
	file *os.File
	dirs []heldDir
}

type heldDir struct {
	path string
	info os.FileInfo // to know ours from one made since by somebody else
}

// lock takes them all, or none and answers Busy. A lock that is there belongs
// to somebody else, however old: it is waited for, never removed.
func (s Store) lock() (*locks, error) {
	l := &locks{}
	f, err := os.OpenFile(filepath.Join(s.state(), "logins.lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, WriteFailed
	}
	l.file = f
	wait, step := s.wait()
	for end := time.Now().Add(wait); syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil; time.Sleep(step) {
		if time.Now().After(end) {
			l.release()
			return nil, Busy
		}
	}
	// proper-lockfile: a directory named <path>.lock, whose date its owner
	// refreshes. One not refreshed for 10 s is taken for abandoned.
	for _, p := range []string{s.claude(), s.config()} {
		p += ".lock"
		end := time.Now().Add(min(wait, 10*time.Second))
		for {
			err := os.Mkdir(p, 0o700)
			if err == nil {
				break
			}
			if !os.IsExist(err) {
				l.release()
				return nil, WriteFailed
			}
			if time.Now().After(end) {
				l.release()
				return nil, Busy
			}
			l.refresh()
			time.Sleep(step)
		}
		info, err := os.Lstat(p)
		if err != nil {
			l.release()
			return nil, Busy
		}
		l.dirs = append(l.dirs, heldDir{p, info})
	}
	if !l.ours() {
		l.release()
		return nil, Busy
	}
	return l, nil
}

func (h heldDir) ours() bool {
	now, err := os.Lstat(h.path)
	return err == nil && os.SameFile(now, h.info)
}

func (l *locks) ours() bool {
	for _, h := range l.dirs {
		if !h.ours() {
			return false
		}
	}
	return true
}

func (l *locks) refresh() {
	for _, h := range l.dirs {
		if h.ours() {
			now := time.Now()
			os.Chtimes(h.path, now, now)
		}
	}
}

func (l *locks) release() {
	for _, h := range l.dirs {
		if h.ours() {
			os.Remove(h.path)
		}
	}
	l.file.Close() // and its flock
}
