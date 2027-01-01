package main

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/tungsten-w/clawd-office/internal/office"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

// The shared folder of a swarm whose members are on several machines. Each
// engine compares three things for each file: what is here, what the office
// has, and what both had the last time. What changed on one side only goes to
// the other; if both changed, the one of the office keeps the name and ours
// goes in a file beside it, so nothing is lost.

const (
	shareCalm = 1500 * time.Millisecond // a file that just changed may not be finished
	shareTime = 3 * time.Minute
)

type stamp struct {
	size int64
	mod  time.Time
	exec bool
	hash string
}

type sharer struct {
	base, token, swarm string
	root               *os.Root // nothing goes out of it, whatever the links inside
	state              string   // where last is kept
	machine            string

	mu   sync.Mutex
	last map[string]string // path -> hash, the last time both sides had the same
	seen map[string]stamp  // to read again only what changed
	rev  int64             // of the office, when all was the same
	done bool              // once at least
	told map[string]bool
	full map[string]string // contents the office has no room for
	news []string          // faults to tell the office
}

var shareHTTP = &http.Client{Transport: &http.Transport{Proxy: nil, ResponseHeaderTimeout: time.Minute, IdleConnTimeout: 30 * time.Second}}

// newSharer shares dir. id is that of the swarm: another one with the same
// name never uses what is remembered here.
func newSharer(base, token, swarm, id, machine, dir, states string) (*sharer, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256([]byte(id + "\n" + dir))
	x := &sharer{base: base, token: token, swarm: swarm, root: root, machine: machine, state: filepath.Join(states, hex.EncodeToString(sum[:8])+".partage"),
		last: map[string]string{}, seen: map[string]stamp{}, told: map[string]bool{}, full: map[string]string{}}
	if b, err := os.ReadFile(x.state); err == nil {
		json.Unmarshal(b, &x.last)
	}
	return x, nil
}

func (x *sharer) tell(text string) {
	if !x.told[text] {
		x.told[text] = true
		x.news = append(x.news, text)
	}
}

// faults gives what is to be told, once.
func (x *sharer) faults() []string {
	x.mu.Lock()
	defer x.mu.Unlock()
	l := x.news
	x.news = nil
	return l
}

func (x *sharer) call(ctx context.Context, method, rest string, q url.Values, body io.Reader) (*http.Response, error) {
	u := x.base + "/office/partage/" + url.PathEscape(x.swarm) + rest
	if q != nil {
		u += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, u, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set(talk.Header, x.token)
	return shareHTTP.Do(req)
}

func said(res *http.Response) error {
	b, _ := io.ReadAll(io.LimitReader(res.Body, 1<<10))
	return fmt.Errorf("%d %s", res.StatusCode, strings.TrimSpace(string(b)))
}

func (x *sharer) index(ctx context.Context) (at office.SharedIndex, err error) {
	res, err := x.call(ctx, "GET", "", nil, nil)
	if err != nil {
		return at, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return at, said(res)
	}
	return at, json.NewDecoder(io.LimitReader(res.Body, 64<<20)).Decode(&at)
}

// scan reads what is here. fresh lists the files that are still moving.
func (x *sharer) scan() (here map[string]stamp, fresh map[string]bool, err error) {
	here, fresh = map[string]stamp{}, map[string]bool{}
	err = fs.WalkDir(x.root.FS(), ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if p == "." {
				return err
			}
			return nil // it left in the meantime, or is not ours to read
		}
		if p == "." {
			return nil
		}
		if !office.Shareable(p) {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		st, err := d.Info()
		if err != nil {
			return nil
		}
		if st.Size() > office.MaxShared {
			x.tell("too big to be shared: " + p)
			fresh[p] = true // left alone, on both sides
			return nil
		}
		s := stamp{size: st.Size(), mod: st.ModTime(), exec: st.Mode()&0o100 != 0}
		if was, ok := x.seen[p]; ok && was.size == s.size && was.mod.Equal(s.mod) {
			s.hash = was.hash
		} else if s.hash, err = x.hash(p); err != nil {
			fresh[p] = true
			return nil
		}
		if time.Since(s.mod) < shareCalm {
			fresh[p] = true
		} else {
			x.seen[p] = s
		}
		here[p] = s
		return nil
	})
	return here, fresh, err
}

func (x *sharer) hash(p string) (string, error) {
	f, err := x.root.Open(p)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

var (
	errMoved = errors.New("it changed in the meantime")
	errFull  = errors.New("the shared folder is full")
)

// sync makes both sides the same. rev is the last change the office spoke of,
// 0 when it is not known. With all, also the files that were just written: at
// the end of a turn nobody writes them any more.
func (x *sharer) sync(ctx context.Context, rev int64, all bool) error {
	x.mu.Lock()
	defer x.mu.Unlock()
	var err error
	for range 4 { // again if somebody else was faster
		if err = x.pass(ctx, rev, all); !errors.Is(err, errMoved) {
			return err
		}
		rev = 0
	}
	return err
}

func (x *sharer) pass(ctx context.Context, rev int64, all bool) error {
	here, fresh, err := x.scan()
	if err != nil {
		return err
	}
	if len(here) == 0 && len(fresh) == 0 && len(x.last) > 0 {
		x.last = map[string]string{} // the folder itself was removed: that is not a wish to delete everything
	}
	if x.done && rev != 0 && rev == x.rev && !x.changed(here, fresh, all) {
		return nil
	}
	at, err := x.index(ctx)
	if err != nil {
		return err
	}
	names := []string{}
	for p := range here {
		names = append(names, p)
	}
	for p := range at.Files {
		if _, ok := here[p]; !ok && office.Shareable(p) {
			names = append(names, p)
		}
	}
	for p := range x.last {
		if _, ok := at.Files[p]; !ok && here[p].hash == "" {
			delete(x.last, p) // gone on both sides
		}
	}
	slices.Sort(names)
	was := fmt.Sprint(len(x.last)) // cheap: saved below anyway when something moved
	moved, left := false, false
	var bad error
	for _, p := range names {
		l, r, b := here[p].hash, at.Files[p].Hash, x.last[p]
		if fresh[p] && (!all || l == "") {
			left = left || l != "" && l != b
			continue
		}
		if l != "" && x.full[p] == l {
			continue
		}
		err := error(nil)
		switch {
		case l == r:
			if l != b {
				x.last[p], moved = l, true
			}
			continue
		case l == b, l == "": // changed there, or deleted here while it changed there
			if l == "" && r == b { // deleted here
				err = x.remove(ctx, p, r)
			} else {
				err = x.fetch(ctx, p, here[p], at.Files[p])
			}
		case r == b, r == "": // changed here
			err = x.push(ctx, p, p, r, here[p].exec)
		default: // on both sides
			err = x.aside(ctx, p, here[p], at.Files[p])
		}
		moved = true
		switch {
		case errors.Is(err, errMoved):
			bad = err
		case errors.Is(err, errFull): // not worth sending again and again
			x.full[p] = l
			x.tell("not shared, the folder is full: " + p)
		case err != nil && ctx.Err() != nil:
			x.save()
			return ctx.Err()
		case err != nil:
			x.tell("not shared: " + p + ": " + err.Error())
			left = true
			if bad == nil {
				bad = err
			}
		}
	}
	if moved || was != fmt.Sprint(len(x.last)) {
		if err := x.save(); err != nil {
			return err
		}
	}
	if bad == nil && !left {
		// Our own changes made it grow: the next pass sees it once more.
		x.rev, x.done = at.Rev, true
	}
	return bad
}

func (x *sharer) changed(here map[string]stamp, fresh map[string]bool, all bool) bool {
	n := 0
	for p, s := range here {
		if fresh[p] && !all {
			n++
			continue
		}
		if x.last[p] != s.hash {
			return true
		}
		n++
	}
	return n != len(x.last)
}

func (x *sharer) save() error {
	b, err := json.Marshal(x.last)
	if err != nil {
		return err
	}
	if err := os.WriteFile(x.state+".tmp", b, 0o600); err != nil {
		return err
	}
	return os.Rename(x.state+".tmp", x.state)
}

func (x *sharer) push(ctx context.Context, from, to, was string, exec bool) error {
	f, err := x.root.Open(from)
	if errors.Is(err, fs.ErrNotExist) {
		return errMoved
	}
	if err != nil {
		return err
	}
	defer f.Close()
	q := url.Values{"path": {to}, "was": {was}}
	if exec {
		q.Set("exec", "1")
	}
	// Read first: a file that grows under a request would break it.
	b, err := io.ReadAll(io.LimitReader(f, office.MaxShared+1))
	if err != nil {
		return err
	}
	res, err := x.call(ctx, "PUT", "", q, bytes.NewReader(b))
	if err != nil {
		return err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusOK:
		var got office.SharedFile
		if err := json.NewDecoder(res.Body).Decode(&got); err != nil {
			return err
		}
		x.last[to] = got.Hash
		return nil
	case http.StatusConflict:
		return errMoved
	case http.StatusRequestEntityTooLarge:
		return errFull
	}
	return said(res)
}

func (x *sharer) remove(ctx context.Context, p, was string) error {
	res, err := x.call(ctx, "DELETE", "", url.Values{"path": {p}, "was": {was}}, nil)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusNoContent:
		delete(x.last, p)
		return nil
	case http.StatusConflict:
		return errMoved
	}
	return said(res)
}

// same: the file here is still the one that was scanned.
func (x *sharer) same(p string, was stamp) bool {
	st, err := x.root.Lstat(p)
	if was.hash == "" {
		return errors.Is(err, fs.ErrNotExist)
	}
	return err == nil && st.Mode().IsRegular() && st.Size() == was.size && st.ModTime().Equal(was.mod)
}

// fetch takes the file of the office; without a hash it was deleted there.
func (x *sharer) fetch(ctx context.Context, p string, was stamp, f office.SharedFile) error {
	if f.Hash == "" {
		if !x.same(p, was) {
			return errMoved
		}
		if err := x.root.Remove(p); err != nil {
			return err
		}
		delete(x.last, p)
		for d := path.Dir(p); d != "."; d = path.Dir(d) {
			if x.root.Remove(d) != nil { // not empty
				break
			}
		}
		return nil
	}
	res, err := x.call(ctx, "GET", "/"+f.Hash, nil, nil)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return errMoved
	}
	if res.StatusCode != http.StatusOK {
		return said(res)
	}
	dir := path.Dir(p)
	if err := x.root.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp := path.Join(dir, office.SyncTemp+f.Hash[:16])
	x.root.Remove(tmp) // of a transfer that was cut
	mode := fs.FileMode(0o644)
	if f.Exec {
		mode = 0o755
	}
	h, err := x.root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	defer x.root.Remove(tmp) // nothing left there once renamed
	sum := sha256.New()
	_, err = io.Copy(io.MultiWriter(h, sum), io.LimitReader(res.Body, office.MaxShared+1))
	if e := h.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	if hex.EncodeToString(sum.Sum(nil)) != f.Hash {
		return errors.New("it was cut on the way")
	}
	if !x.same(p, was) {
		return errMoved
	}
	if err := x.root.Rename(tmp, p); err != nil {
		return err
	}
	x.last[p] = f.Hash
	delete(x.seen, p) // read again: a change in the same instant would not show
	return nil
}

// aside: changed on both sides. Ours goes in a file beside it.
func (x *sharer) aside(ctx context.Context, p string, was stamp, f office.SharedFile) error {
	ext := path.Ext(p)
	other := fmt.Sprintf("%s (%s %s)%s", strings.TrimSuffix(p, ext), x.machine, time.Now().Format("150405.000"), ext)
	if !x.same(p, was) {
		return errMoved
	}
	if err := x.root.Rename(p, other); err != nil {
		return err
	}
	x.tell("changed on two machines at once: " + p + ", ours is in " + other)
	err := x.push(ctx, other, other, "", was.exec)
	return cmp.Or(x.fetch(ctx, p, stamp{}, f), err)
}
