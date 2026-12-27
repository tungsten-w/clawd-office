// Package voice turns speech recorded by the dialogue page into text. The
// microphone is the one of the device showing the page, whatever machine
// the agent runs on; recognition runs here, offline, and the sound stays in
// memory (never written to disk, never sent to another service).
//
// It needs sherpa-onnx and a transducer model in Dir, which
// scripts/install-voice.sh downloads. Without them the feature is off.
package voice

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

const (
	rate   = 16000
	maxWav = 44 + 40*rate*2 // the page cuts long before 40 s
)

// Service serves /voice.
type Service struct {
	Dir       string // bin/, lib/, model/
	Gate      talk.Gate
	HTTPSPort int // where the page can use the microphone, 0: nowhere

	one chan struct{} // recognition takes all cores: one at a time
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
//	GET  /voice       {"ready","https"}
//	POST /voice/warm  recording starts: get the model off the disk
//	POST /voice       a WAV (16 kHz, mono, 16 bits) -> {"text"}
func (s *Service) Register(mux *http.ServeMux) {
	s.one = make(chan struct{}, 1)
	mux.HandleFunc("GET /voice", func(w http.ResponseWriter, r *http.Request) {
		reply(w, map[string]any{"ready": s.ready(), "https": s.HTTPSPort})
	})
	mux.HandleFunc("POST /voice/warm", s.guard(func(w http.ResponseWriter, r *http.Request) {
		if f, err := os.Open(s.model("encoder.int8.weights")); err == nil {
			io.Copy(io.Discard, f)
			f.Close()
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("POST /voice", s.guard(s.transcribe))
}

func (s *Service) model(name string) string { return filepath.Join(s.Dir, "model", name) }
func (s *Service) bin() string              { return filepath.Join(s.Dir, "bin", "sherpa-onnx-offline") }

func (s *Service) ready() bool {
	for _, p := range []string{s.bin(), s.model("tokens.txt"), s.model("encoder.int8.onnx")} {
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

func (s *Service) transcribe(w http.ResponseWriter, r *http.Request) {
	wav, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxWav))
	if err != nil || !goodWav(wav) {
		http.Error(w, "son illisible", http.StatusBadRequest)
		return
	}
	select {
	case s.one <- struct{}{}:
		defer func() { <-s.one }()
	case <-r.Context().Done():
		return
	}
	text, err := s.run(r.Context(), wav)
	if err != nil {
		http.Error(w, "la transcription a échoué : "+err.Error(), http.StatusBadGateway)
		return
	}
	reply(w, map[string]string{"text": text})
}

// goodWav checks the one format the page sends.
func goodWav(b []byte) bool {
	return len(b) > 44 && string(b[:4]) == "RIFF" && string(b[8:16]) == "WAVEfmt " &&
		binary.LittleEndian.Uint16(b[20:]) == 1 && binary.LittleEndian.Uint16(b[22:]) == 1 &&
		binary.LittleEndian.Uint32(b[24:]) == rate && binary.LittleEndian.Uint16(b[34:]) == 16 &&
		string(b[36:40]) == "data" && int(binary.LittleEndian.Uint32(b[40:])) == len(b)-44
}

func (s *Service) run(ctx context.Context, wav []byte) (string, error) {
	fd, err := unix.MemfdCreate("voice", unix.MFD_CLOEXEC)
	if err != nil {
		return "", err
	}
	f := os.NewFile(uintptr(fd), "voice")
	defer f.Close()
	if _, err := f.Write(wav); err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, s.bin(), "--num-threads=2", "--model-type=nemo_transducer",
		"--tokens="+s.model("tokens.txt"), "--encoder="+s.model("encoder.int8.onnx"),
		"--decoder="+s.model("decoder.int8.onnx"), "--joiner="+s.model("joiner.int8.onnx"),
		"/proc/self/fd/"+strconv.Itoa(3))
	cmd.ExtraFiles = []*os.File{f}
	cmd.Env = []string{"LD_LIBRARY_PATH=" + filepath.Join(s.Dir, "lib")}
	var out bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &out
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return "", errors.New("trop long")
		}
		return "", err
	}
	return parse(out.String())
}

// parse finds the result among the log lines.
func parse(out string) (string, error) {
	for _, l := range strings.Split(out, "\n") {
		var res struct{ Text *string }
		if strings.HasPrefix(l, "{") && json.Unmarshal([]byte(l), &res) == nil && res.Text != nil {
			return strings.TrimSpace(*res.Text), nil
		}
	}
	return "", errors.New("pas de résultat")
}

func reply(w http.ResponseWriter, v any) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
