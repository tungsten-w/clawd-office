package talk

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

// The live terminal: the browser draws the pane cell for cell and its
// keystrokes go to the program as they are.
//
//	GET  /talk/{sid}/term    SSE "frame" (Frame), "gone" when it ended
//	POST /talk/{sid}/input   {"data"} raw bytes, or {"paste"}
//
// It copies the pane rather than attaching a tmux client: nothing changes
// for whoever has the real terminal open (size, current window, status).

// Frame is what a pane shows.
type Frame struct {
	Cols   int    `json:"cols"`
	Rows   int    `json:"rows"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
	Cursor bool   `json:"cursor"`
	Alt    bool   `json:"alt"`
	Mouse  int    `json:"mouse"`  // DEC mode: 0, 1000, 1002, 1003
	SGR    bool   `json:"sgr"`    // mouse reports in the 1006 format
	AppCur bool   `json:"appcur"` // arrows as ESC O x
	Screen string `json:"screen"` // one line per row, with SGR sequences
	// Push holds the lines that scrolled off the top since the last frame.
	Push string `json:"push,omitempty"`

	Reset bool `json:"reset,omitempty"` // first of a stream: forget what was drawn

	history int
}

const (
	frameEvery = 33 * time.Millisecond
	idleEvery  = 150 * time.Millisecond
	activeFor  = 2 * time.Second
	maxHistory = 2000
	maxInput   = 4096
)

const frameFormat = "#{pane_width},#{pane_height},#{cursor_x},#{cursor_y},#{cursor_flag},#{alternate_on}," +
	"#{mouse_standard_flag},#{mouse_button_flag},#{mouse_all_flag},#{mouse_sgr_flag},#{keypad_cursor_flag},#{history_size}"

func parseFrame(out string) (Frame, error) {
	head, screen, _ := strings.Cut(out, "\n")
	f := strings.Split(head, ",")
	if len(f) != 12 {
		return Frame{}, errors.New("tmux: unexpected answer")
	}
	n := make([]int, len(f))
	for i, v := range f {
		n[i], _ = strconv.Atoi(v) // empty on old versions: 0
	}
	if n[0] < 1 || n[1] < 1 {
		return Frame{}, errors.New("tmux: unexpected answer")
	}
	fr := Frame{Cols: n[0], Rows: n[1], X: n[2], Y: n[3], Cursor: n[4] == 1, Alt: n[5] == 1, SGR: n[9] == 1, AppCur: n[10] == 1,
		Screen: strings.TrimSuffix(screen, "\n"), history: n[11]}
	switch {
	case n[8] == 1:
		fr.Mouse = 1003
	case n[7] == 1:
		fr.Mouse = 1002
	case n[6] == 1:
		fr.Mouse = 1000
	}
	return fr, nil
}

func (s *Service) frame(ctx context.Context, socket, pane string) (Frame, error) {
	// One call: the cursor and the cells belong to the same instant.
	out, err := s.tmux(ctx, socket, "", "display-message", "-p", "-t", pane, frameFormat, ";", "capture-pane", "-p", "-e", "-N", "-t", pane)
	if err != nil {
		return Frame{}, err
	}
	return parseFrame(string(out))
}

func (s *Service) term(w http.ResponseWriter, r *http.Request) {
	sess, ok := s.session(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	socket, pane, ok := s.pane(ctx, sess)
	if !ok {
		http.Error(w, "this session is not running in tmux", http.StatusConflict)
		return
	}
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")

	var last Frame
	first := true
	now := time.Now()
	changed, asked, checked, wrote := now, time.Time{}, now, now
	t := time.NewTicker(frameEvery)
	defer t.Stop()
	for ; ; now = time.Now() {
		active := now.Sub(changed) < activeFor || now.UnixNano()-s.typed.Load() < int64(activeFor)
		if active || now.Sub(asked) >= idleEvery {
			asked = now
			// The session may end and leave its shell in the pane.
			if now.Sub(checked) > 2*time.Second {
				checked = now
				cur, ok := claudestate.FindSession(s.Opts, r.PathValue("sid"))
				so, pa, in := s.pane(ctx, cur)
				if !ok || !in {
					if ctx.Err() == nil {
						fmt.Fprint(w, "event: gone\ndata: {}\n\n")
						fl.Flush()
					}
					return
				}
				if so != socket || pa != pane {
					return // moved: the browser reconnects
				}
			}
			f, err := s.frame(ctx, socket, pane)
			if err != nil {
				return
			}
			if grown := f.history - last.history; !f.Alt && grown > 0 {
				if out, err := s.tmux(ctx, socket, "", "capture-pane", "-p", "-e", "-N", "-S", strconv.Itoa(-min(grown, maxHistory)), "-E", "-1", "-t", pane); err == nil {
					f.Push = strings.TrimSuffix(string(out), "\n")
				}
			}
			if f.Alt { // its history belongs to the shell underneath
				f.history = last.history
			}
			push := f.Push
			f.Push = ""
			if first || push != "" || f != last {
				last, changed = f, now
				f.Push, f.Reset = push, first
				first = false
				b, _ := json.Marshal(f)
				if _, err := fmt.Fprintf(w, "event: frame\ndata: %s\n\n", b); err != nil {
					return
				}
				fl.Flush()
				wrote = now
			}
		}
		if now.Sub(wrote) > 10*time.Second {
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			fl.Flush()
			wrote = now
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func (s *Service) input(w http.ResponseWriter, r *http.Request) {
	sess, ok := s.session(w, r)
	if !ok {
		return
	}
	var req struct{ Data, Paste string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&req) != nil || (req.Data == "") == (req.Paste == "") || len(req.Data) > maxInput {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	ctx := r.Context()
	// Looked up each time: never type into the shell a session left behind.
	socket, pane, ok := s.pane(ctx, sess)
	if !ok {
		http.Error(w, "this session is not running in tmux", http.StatusConflict)
		return
	}
	s.typed.Store(time.Now().UnixNano())
	// Someone scrolling back in tmux: keys would drive its copy mode.
	if out, err := s.tmux(ctx, socket, "", "display-message", "-p", "-t", pane, "#{pane_in_mode}"); err == nil && strings.TrimSpace(string(out)) == "1" {
		s.tmux(ctx, socket, "", "send-keys", "-t", pane, "-X", "cancel")
	}
	var err error
	if req.Paste != "" {
		err = s.paste(ctx, socket, pane, req.Paste)
	} else {
		args := []string{"send-keys", "-t", pane, "-H"}
		for _, b := range []byte(req.Data) {
			args = append(args, strconv.FormatUint(uint64(b), 16))
		}
		_, err = s.tmux(ctx, socket, "", args...)
	}
	if err != nil {
		http.Error(w, "tmux: "+err.Error(), http.StatusBadGateway)
		return
	}
	s.typed.Store(time.Now().UnixNano())
	w.WriteHeader(http.StatusNoContent)
}

// paste is bracketed when the program asked for it, so newlines stay inside
// the prompt.
func (s *Service) paste(ctx context.Context, socket, pane, text string) error {
	text = cleanText(text)
	if text == "" {
		return nil
	}
	buf := "clawd-office-" + strings.TrimPrefix(pane, "%")
	if _, err := s.tmux(ctx, socket, text, "load-buffer", "-b", buf, "-"); err != nil {
		return err
	}
	_, err := s.tmux(ctx, socket, "", "paste-buffer", "-p", "-d", "-b", buf, "-t", pane)
	return err
}
