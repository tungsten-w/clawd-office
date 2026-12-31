package office

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
)

// The shared folder of a swarm that is on several machines. The office keeps
// the reference copy; each engine brings its changes and takes those of the
// others (cmd/clawd-office/partage.go). A file is stored under its hash, so
// the names that the agents choose never become a path on this server.

// SharedFile is one file of the shared folder.
type SharedFile struct {
	Hash string `json:"hash"`
	Size int64  `json:"size"`
	Exec bool   `json:"exec,omitempty"`
}

// SharedIndex is the whole folder. Rev grows with each change.
type SharedIndex struct {
	Rev   int64                 `json:"rev"`
	Files map[string]SharedFile `json:"files"`
}

const (
	MaxShared      = 64 << 20 // bytes of one file
	maxSharedAll   = 2 << 30
	maxSharedFiles = 20000
	sharedDir      = "partages"
)

// Private to each machine: rebuilt there, or settings that could make another
// agent run a command.
var unshared = map[string]bool{".git": true, ".hg": true, ".svn": true, "node_modules": true, ".venv": true, "venv": true, "__pycache__": true,
	".cache": true, ".claude": true, ".mcp.json": true, ".codex": true, ".opencode": true, "opencode.json": true, "opencode.jsonc": true}

const unsharedWords = ".git, node_modules, virtual environments, caches, and the settings of the agents"

// SyncTemp starts the name of a file that is being received.
const SyncTemp = ".clawd-sync-"

// Shareable: this relative path, with slashes, may go to the other machines.
func Shareable(p string) bool {
	if p == "" || len(p) > 600 || p != path.Clean(p) || !filepath.IsLocal(filepath.FromSlash(p)) || strings.ContainsFunc(p, func(r rune) bool { return r < ' ' || r == '\\' || r == 0x7f || r == 0xfffd }) {
		return false
	}
	for _, part := range strings.Split(p, "/") {
		if unshared[strings.ToLower(part)] || strings.HasPrefix(part, SyncTemp) {
			return false
		}
	}
	return true
}

var hashRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

var (
	errShareConflict = errors.New("this file changed in the meantime")
	errShareFull     = errors.New("the shared folder is full")
)

// share is the reference copy of one swarm.
type share struct {
	mu  sync.Mutex
	dir string
	at  SharedIndex
}

// shareOf opens the copy of a swarm. s.mu is held.
func (s *Service) shareOf(w *Swarm) (*share, error) {
	if s.Path == "" {
		return nil, errors.New("no place for the shared files")
	}
	id := w.id()
	if x := s.shares[id]; x != nil {
		return x, nil
	}
	x := &share{dir: filepath.Join(filepath.Dir(s.Path), sharedDir, id), at: SharedIndex{Files: map[string]SharedFile{}}}
	if err := os.MkdirAll(x.dir, 0o700); err != nil {
		return nil, err
	}
	b, err := os.ReadFile(filepath.Join(x.dir, "index.json"))
	if err == nil {
		err = json.Unmarshal(b, &x.at)
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if s.shares == nil {
		s.shares = map[string]*share{}
	}
	s.shares[id] = x
	return x, nil
}

func (x *share) rev() int64 {
	x.mu.Lock()
	defer x.mu.Unlock()
	return x.at.Rev
}

// set changes one file if it still is what the engine believes, "" for none.
func (x *share) set(name, was string, f *SharedFile) error {
	x.mu.Lock()
	defer x.mu.Unlock()
	old := x.at.Files[name]
	if old.Hash != was {
		return errShareConflict
	}
	next := SharedIndex{Rev: x.at.Rev + 1, Files: make(map[string]SharedFile, len(x.at.Files)+1)}
	total := int64(0)
	for k, v := range x.at.Files {
		if f != nil && (strings.HasPrefix(k, name+"/") || strings.HasPrefix(name, k+"/")) {
			return errShareConflict // a file and a folder with the same name
		}
		if k != name {
			next.Files[k] = v
			total += v.Size
		}
	}
	if f != nil {
		if total+f.Size > maxSharedAll || len(next.Files) >= maxSharedFiles {
			return errShareFull
		}
		next.Files[name] = *f
	}
	b, err := json.Marshal(next)
	if err != nil {
		return err
	}
	tmp := filepath.Join(x.dir, "index.tmp")
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, filepath.Join(x.dir, "index.json")); err != nil {
		return err
	}
	x.at = next
	x.drop(old.Hash)
	return nil
}

// drop removes a content that no file has any more. x.mu is held.
func (x *share) drop(hash string) {
	if hash == "" {
		return
	}
	for _, f := range x.at.Files {
		if f.Hash == hash {
			return
		}
	}
	os.Remove(filepath.Join(x.dir, hash))
}

// take stores a content and gives its hash.
func (x *share) take(r io.Reader) (f SharedFile, tmp string, err error) {
	h, err := os.CreateTemp(x.dir, ".in-*")
	if err != nil {
		return f, "", err
	}
	sum := sha256.New()
	n, err := io.Copy(io.MultiWriter(h, sum), r)
	if e := h.Close(); err == nil {
		err = e
	}
	if err != nil {
		os.Remove(h.Name())
		return f, "", err
	}
	return SharedFile{Hash: hex.EncodeToString(sum.Sum(nil)), Size: n}, h.Name(), nil
}

// sweepShares removes the copies of the swarms the board has forgotten; each
// machine keeps its own folder. s.mu is held.
func (s *Service) sweepShares() {
	if s.Path == "" {
		return
	}
	root := filepath.Join(filepath.Dir(s.Path), sharedDir)
	l, _ := os.ReadDir(root)
	for _, d := range l {
		if !slices.ContainsFunc(s.st.Swarms, func(w *Swarm) bool { return w.id() == d.Name() }) {
			delete(s.shares, d.Name())
			if err := os.RemoveAll(filepath.Join(root, d.Name())); err != nil {
				log.Printf("office: %v", err)
			}
		}
	}
}

// registerShares adds, for the engines:
//
//	GET    /office/partage/{name}              SharedIndex
//	GET    /office/partage/{name}/{hash}       a content
//	PUT    /office/partage/{name}?path=&was=   brings a file; 409: it changed
//	DELETE /office/partage/{name}?path=&was=   removes it
func (s *Service) registerShares(mux *http.ServeMux, guard func(http.HandlerFunc) http.HandlerFunc, reply func(http.ResponseWriter, any)) {
	on := func(f func(http.ResponseWriter, *http.Request, *share)) http.HandlerFunc {
		return guard(func(w http.ResponseWriter, r *http.Request) {
			s.mu.Lock()
			var x *share
			err := errors.New("no such swarm")
			for _, sw := range s.st.Swarms {
				if sw.Name == r.PathValue("name") && sw.Auto != nil {
					x, err = s.shareOf(sw)
				}
			}
			s.mu.Unlock()
			if err != nil {
				http.Error(w, err.Error(), http.StatusNotFound)
				return
			}
			f(w, r, x)
		})
	}
	fail := func(w http.ResponseWriter, err error) {
		code, big := http.StatusInternalServerError, &http.MaxBytesError{}
		switch {
		case errors.Is(err, errShareConflict):
			code = http.StatusConflict
		case errors.Is(err, errShareFull), errors.As(err, &big):
			code = http.StatusRequestEntityTooLarge
		}
		http.Error(w, err.Error(), code)
	}
	mux.HandleFunc("GET /office/partage/{name}", on(func(w http.ResponseWriter, r *http.Request, x *share) {
		x.mu.Lock()
		at := x.at // never changed in place
		x.mu.Unlock()
		reply(w, at)
	}))
	mux.HandleFunc("GET /office/partage/{name}/{hash}", on(func(w http.ResponseWriter, r *http.Request, x *share) {
		if !hashRe.MatchString(r.PathValue("hash")) {
			http.Error(w, "bad hash", http.StatusBadRequest)
			return
		}
		f, err := os.Open(filepath.Join(x.dir, r.PathValue("hash")))
		if err != nil {
			http.Error(w, "no such content", http.StatusNotFound)
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", "application/octet-stream")
		io.Copy(w, f)
	}))
	name := func(w http.ResponseWriter, r *http.Request) (string, string, bool) {
		p, was := r.URL.Query().Get("path"), r.URL.Query().Get("was")
		if !Shareable(p) || was != "" && !hashRe.MatchString(was) {
			http.Error(w, "bad path", http.StatusBadRequest)
			return "", "", false
		}
		return p, was, true
	}
	mux.HandleFunc("PUT /office/partage/{name}", on(func(w http.ResponseWriter, r *http.Request, x *share) {
		p, was, ok := name(w, r)
		if !ok {
			return
		}
		f, tmp, err := x.take(http.MaxBytesReader(w, r.Body, MaxShared))
		if err != nil {
			fail(w, err)
			return
		}
		f.Exec = r.URL.Query().Get("exec") == "1"
		x.mu.Lock() // the content is there before a name points to it
		err = os.Rename(tmp, filepath.Join(x.dir, f.Hash))
		x.mu.Unlock()
		if err == nil {
			err = x.set(p, was, &f)
		}
		if err != nil {
			os.Remove(tmp)
			x.mu.Lock()
			x.drop(f.Hash)
			x.mu.Unlock()
			fail(w, err)
			return
		}
		reply(w, f)
	}))
	mux.HandleFunc("DELETE /office/partage/{name}", on(func(w http.ResponseWriter, r *http.Request, x *share) {
		p, was, ok := name(w, r)
		if !ok {
			return
		}
		if err := x.set(p, was, nil); err != nil {
			fail(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
}

// placeRules tells a member where the others are and what the folder shares.
func (w *Swarm) placeRules(p *Peer) string {
	l := w.machines()
	if len(l) < 2 || p.Deployed {
		return ""
	}
	return fmt.Sprintf("\nThe members are on several machines (%s); you are on %s. The shared folder is copied between them within seconds, and always before and after a turn. Not copied: %s, symbolic links, files over %d MB. So name files by their path inside the folder, never an absolute one, and do not count on a program or a local server started by another member. If two members change the same file at once, one version is kept aside in a file with the name of its machine: merge it.",
		strings.Join(l, ", "), machineOf(p), unsharedWords, MaxShared>>20)
}
