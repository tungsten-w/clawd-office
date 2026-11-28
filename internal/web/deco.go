package web

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"sync"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

// decoStore keeps the office decoration made in the web "déco" mode
// (furniture moved, stored or added), shared by every viewer. It lives in
// deco.json next to the talk token. When a talk token exists, saving needs
// it; reading is public like the rest of the office.
type decoStore struct {
	mu        sync.Mutex
	path      string
	tokenPath string
}

const decoMax = 256 << 10

func newDecoStore(tokenPath string) *decoStore {
	dir := filepath.Dir(tokenPath)
	if tokenPath == "" {
		if d, err := os.UserConfigDir(); err == nil {
			dir = filepath.Join(d, "clawd-office")
		}
	}
	return &decoStore{path: filepath.Join(dir, "deco.json"), tokenPath: tokenPath}
}

func (s *decoStore) get(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	b, err := os.ReadFile(s.path)
	s.mu.Unlock()
	if errors.Is(err, fs.ErrNotExist) {
		b, err = []byte(`{"rooms":{}}`), nil
	}
	if err != nil {
		http.Error(w, "cannot read deco", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	_, _, on := s.auth(r)
	if on {
		w.Header().Set("X-Clawd-Deco-Auth", "token")
	}
	w.Write(b)
}

func (s *decoStore) auth(r *http.Request) (ok bool, authorized bool, on bool) {
	authorized, on = talk.Authorized(r, s.tokenPath)
	return !on || authorized, authorized, on
}

func (s *decoStore) put(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if ok, _, _ := s.auth(r); !ok {
		http.Error(w, "bad token", http.StatusUnauthorized)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, decoMax))
	if err != nil {
		http.Error(w, "too big", http.StatusRequestEntityTooLarge)
		return
	}
	var v struct {
		Rooms map[string]json.RawMessage `json:"rooms"`
	}
	if err := json.Unmarshal(body, &v); err != nil || v.Rooms == nil {
		http.Error(w, "bad deco", http.StatusBadRequest)
		return
	}
	for _, raw := range v.Rooms {
		var room map[string]json.RawMessage
		if json.Unmarshal(raw, &room) != nil {
			http.Error(w, "bad room", http.StatusBadRequest)
			return
		}
	}
	out, _ := json.Marshal(v)
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		http.Error(w, "cannot save", http.StatusInternalServerError)
		return
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, out, 0o600); err != nil {
		http.Error(w, "cannot save", http.StatusInternalServerError)
		return
	}
	if err := os.Rename(tmp, s.path); err != nil {
		http.Error(w, "cannot save", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
