// Package voice turns speech into text while it is spoken. The microphone is
// the one of the device showing the dialogue page, whatever machine the
// agent runs on; recognition runs here, offline, and the sound stays in
// memory (never written to disk, never sent to another service).
//
// The work is done by scripts/voice-live.c, one process per recording, which
// scripts/install-voice.sh builds in Dir with its models. Without it the
// feature is off.
package voice

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

const (
	maxChunk = 1 << 20          // 30 s of sound in one request
	maxLen   = 15 * time.Minute // of one recording
	maxLive  = 2                // recordings at once: each takes a core or two
)

// How long a process waits for a recording after the last sign of a page.
var standby = 10 * time.Minute

// Service serves /voice.
type Service struct {
	Dir       string // bin/, lib/, live/ (streaming model), model/ (corrector)
	Gate      talk.Gate
	HTTPSPort int // where the page can use the microphone, 0: nowhere

	mu    sync.Mutex
	spare *engine // loaded, waiting for a recording
	idle  *time.Timer
	live  map[string]*engine
}

// engine is one voice-live process.
type engine struct {
	cmd *exec.Cmd
	in  io.WriteCloser
	out io.ReadCloser

	mu   sync.Mutex // orders the sound
	next int        // number of the chunk expected
	done bool       // no more sound
}

// DefaultDir is ~/.local/share/clawd-office/voice.
func DefaultDir() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, ".local", "share", "clawd-office", "voice")
}

// Register adds the routes.
//
//	GET  /voice                     {"ready","https"}
//	POST /voice/warm                someone may speak soon: get ready
//	POST /voice/live                starts a recording; the answer lasts as
//	                                long as it does: "s <id>", then the lines
//	                                of voice-live
//	POST /voice/live/{id}?n=&end=1  the next sound (16 kHz, mono, 16 bits)
func (s *Service) Register(mux *http.ServeMux) {
	s.live = map[string]*engine{}
	mux.HandleFunc("GET /voice", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"ready": s.ready(), "https": s.HTTPSPort})
	})
	mux.HandleFunc("POST /voice/warm", s.guard(func(w http.ResponseWriter, r *http.Request) {
		s.prepare()
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("POST /voice/live", s.guard(s.listen))
	mux.HandleFunc("POST /voice/live/{id}", s.guard(s.sound))
}

func (s *Service) bin() string { return filepath.Join(s.Dir, "bin", "voice-live") }

func (s *Service) ready() bool {
	for _, p := range []string{s.bin(), filepath.Join(s.Dir, "live", "encoder.onnx")} {
		if _, err := os.Stat(p); err != nil {
			return false
		}
	}
	return true
}

func (s *Service) guard(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ok, on := s.Gate.Authorized(r)
		switch {
		case !on || !s.ready():
			http.Error(w, "la reconnaissance vocale n'est pas installée sur le serveur (scripts/install-voice.sh)", http.StatusNotFound)
		case !ok:
			http.Error(w, "bad token", http.StatusUnauthorized)
		default:
			h(w, r)
		}
	}
}

func (s *Service) start() (*engine, error) {
	e := &engine{cmd: exec.Command(s.bin(), s.Dir)}
	e.cmd.Env = []string{"LD_LIBRARY_PATH=" + filepath.Join(s.Dir, "lib")}
	var err error
	if e.in, err = e.cmd.StdinPipe(); err != nil {
		return nil, err
	}
	if e.out, err = e.cmd.StdoutPipe(); err != nil {
		return nil, err
	}
	return e, e.cmd.Start()
}

func (e *engine) kill() {
	e.cmd.Process.Kill()
	e.cmd.Wait()
}

// prepare keeps one process ready for a while: loading takes seconds.
func (s *Service) prepare() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.spare == nil {
		e, err := s.start()
		if err != nil {
			return
		}
		s.spare = e
	}
	if s.idle != nil {
		s.idle.Stop()
	}
	e := s.spare
	s.idle = time.AfterFunc(standby, func() {
		s.mu.Lock()
		mine := s.spare == e
		if mine {
			s.spare = nil
		}
		s.mu.Unlock()
		if mine {
			e.kill()
		}
	})
}

// take gives the process that is ready, or a new one.
func (s *Service) take() (id string, e *engine, full bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.live) >= maxLive {
		return "", nil, true, nil
	}
	if e, s.spare = s.spare, nil; e == nil {
		if e, err = s.start(); err != nil {
			return "", nil, false, err
		}
	}
	b := make([]byte, 16)
	rand.Read(b)
	id = hex.EncodeToString(b)
	s.live[id] = e
	return id, e, false, nil
}

func (s *Service) listen(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "no streaming", http.StatusInternalServerError)
		return
	}
	id, e, full, err := s.take()
	if full {
		http.Error(w, "deux enregistrements sont déjà en cours", http.StatusTooManyRequests)
		return
	}
	if err != nil {
		http.Error(w, "la reconnaissance vocale ne démarre pas : "+err.Error(), http.StatusBadGateway)
		return
	}
	over := make(chan struct{})
	go func() { // the page left, or forgot us
		t := time.NewTimer(maxLen)
		defer t.Stop()
		select {
		case <-r.Context().Done():
		case <-t.C:
		case <-over:
			return
		}
		e.cmd.Process.Kill()
	}()
	defer func() {
		close(over)
		s.mu.Lock()
		delete(s.live, id)
		s.mu.Unlock()
		e.kill()
	}()
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	io.WriteString(w, "s "+id+"\n")
	fl.Flush()
	for in := bufio.NewReader(e.out); ; {
		l, err := in.ReadString('\n')
		if err != nil {
			return
		}
		if _, err := io.WriteString(w, l); err != nil {
			return
		}
		fl.Flush()
	}
}

func (s *Service) sound(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	e := s.live[r.PathValue("id")]
	s.mu.Unlock()
	if e == nil {
		http.Error(w, "cet enregistrement est terminé", http.StatusGone)
		return
	}
	pcm, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxChunk))
	n, nerr := strconv.Atoi(r.URL.Query().Get("n"))
	if err != nil || nerr != nil || len(pcm)%2 != 0 {
		http.Error(w, "son illisible", http.StatusBadRequest)
		return
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	switch {
	case n > e.next || e.done && n == e.next:
		http.Error(w, "il manque du son", http.StatusConflict)
		return
	case n == e.next: // otherwise sent again after a lost answer
		if _, err := e.in.Write(pcm); err != nil {
			http.Error(w, "la reconnaissance vocale s'est arrêtée", http.StatusGone)
			return
		}
		e.next++
		if r.URL.Query().Get("end") != "" {
			e.done = true
			e.in.Close()
		}
	}
	w.WriteHeader(http.StatusNoContent)
}
