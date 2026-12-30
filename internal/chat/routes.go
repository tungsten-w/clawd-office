package chat

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

var (
	machineRe = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)
	idRe      = regexp.MustCompile(`^[0-9A-Za-z_-]{8,64}$`)
)

// Register adds the routes of the dialogue page. All need the
// talk token or a trusted device.
//
//	GET    /chat/{machine}/{sid}/events         SSE: "conv", "outbox", "link"
//	POST   /chat/{machine}/{sid}/messages       {"id","text","force"}: queue a message
//	POST   /chat/{machine}/{sid}/messages/{id}  {"force"}: send it (again) now
//	DELETE /chat/{machine}/{sid}/messages/{id}  forget it
func (s *Service) Register(mux *http.ServeMux) {
	guard := func(h func(w http.ResponseWriter, r *http.Request, machine, sid string)) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if !authorized(w, r, s.gate) {
				return
			}
			machine, sid := r.PathValue("machine"), r.PathValue("sid")
			if !machineRe.MatchString(machine) || !idRe.MatchString(sid) {
				http.Error(w, "bad agent", http.StatusBadRequest)
				return
			}
			h(w, r, machine, sid)
		}
	}
	mux.HandleFunc("GET /chat/{machine}/{sid}/events", guard(s.events))
	mux.HandleFunc("POST /chat/{machine}/{sid}/messages", guard(s.post))
	mux.HandleFunc("POST /chat/{machine}/{sid}/messages/{id}", guard(s.retry))
	mux.HandleFunc("DELETE /chat/{machine}/{sid}/messages/{id}", guard(s.drop))
}

func (s *Service) post(w http.ResponseWriter, r *http.Request, machine, sid string) {
	var req struct {
		ID, Text string
		Force    bool
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&req) != nil || !idRe.MatchString(req.ID) || strings.TrimSpace(req.Text) == "" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if len(req.Text) > maxText || !utf8.ValidString(req.Text) {
		http.Error(w, "message too long (30,000 characters at most)", http.StatusRequestEntityTooLarge)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	queued := 0
	for _, m := range s.msgs {
		if m.ID == req.ID { // same request again: already have it
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if m.Status == Queued {
			queued++
		}
	}
	if queued >= maxQueued {
		http.Error(w, "too many messages waiting", http.StatusTooManyRequests)
		return
	}
	if _, _, ok := s.dir.Locate(machine); !ok {
		http.Error(w, "machine inconnue", http.StatusNotFound)
		return
	}
	m := &Message{ID: req.ID, Machine: machine, SID: sid, Text: req.Text, Status: Queued, Created: s.now()}
	if req.Force {
		m.Forced = m.Created
	}
	s.msgs = append(s.msgs, m)
	if err := s.changed(); err != nil {
		// Do not promise what a restart would lose. The delivery loop needs
		// s.mu, so the message has not left.
		s.msgs = s.msgs[:len(s.msgs)-1]
		http.Error(w, "the message could not be saved", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

func (s *Service) retry(w http.ResponseWriter, r *http.Request, machine, sid string) {
	var req struct{ Force bool }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, m := range s.msgs {
		if m.ID != r.PathValue("id") || m.Machine != machine || m.SID != sid {
			continue
		}
		if m.Status == Sending || m.Status == Sent {
			http.Error(w, "already gone", http.StatusConflict)
			return
		}
		if m.Status != Queued {
			m.Created = s.now()
		}
		m.Status, m.Why, m.Forced = Queued, "", time.Time{}
		if req.Force {
			m.Forced = s.now()
		}
		s.changed()
		w.WriteHeader(http.StatusNoContent)
		return
	}
	http.Error(w, "unknown message", http.StatusNotFound)
}

func (s *Service) drop(w http.ResponseWriter, r *http.Request, machine, sid string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, m := range s.msgs {
		if m.ID != r.PathValue("id") || m.Machine != machine || m.SID != sid {
			continue
		}
		if m.Status == Sending {
			http.Error(w, "already gone", http.StatusConflict)
			return
		}
		s.msgs = append(s.msgs[:i], s.msgs[i+1:]...)
		s.changed()
		break
	}
	w.WriteHeader(http.StatusNoContent)
}

// events streams one conversation. The daemon of the machine is asked at a
// pace that follows the agent, and only changes travel to the browser.
func (s *Service) events(w http.ResponseWriter, r *http.Request, machine, sid string) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")
	ch, stop := s.subscribe()
	defer stop()

	last := map[string]string{}
	push := func(event string, v any) error {
		b, _ := json.Marshal(v)
		if last[event] == string(b) {
			return nil
		}
		last[event] = string(b)
		_, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, b)
		fl.Flush()
		return err
	}
	type link struct {
		OK  bool   `json:"ok"`
		Why string `json:"why,omitempty"`
	}
	poll := func() error {
		code, body, err := s.call(r.Context(), "GET", machine, sid, "conversation", "")
		if err != nil {
			return push("link", link{Why: "offline"})
		}
		if code != http.StatusOK {
			return push("link", link{Why: explain(code, string(body))})
		}
		var conv struct {
			Messages []claudestate.Message `json:"messages"`
			Tmux     bool                  `json:"tmux"`
			Input    *string               `json:"input"`
			Mode     string                `json:"mode"`
			Audio    string                `json:"audio"`
		}
		if json.Unmarshal(body, &conv) != nil {
			return push("link", link{Why: "unreadable answer"})
		}
		if conv.Input == nil { // daemon from before the dialogue page
			in := ""
			if conv.Tmux {
				in = "tmux"
			}
			conv.Input = &in
		}
		s.seen(machine, sid, conv.Messages)
		if err := push("link", link{OK: true}); err != nil {
			return err
		}
		return push("conv", map[string]any{"messages": conv.Messages, "input": *conv.Input, "mode": conv.Mode, "audio": conv.Audio})
	}

	if push("outbox", s.list(machine, sid)) != nil || poll() != nil {
		return
	}
	polled, pinged, hurry := time.Now(), time.Now(), time.Time{}
	t := time.NewTicker(500 * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ch:
			if push("outbox", s.list(machine, sid)) != nil {
				return
			}
			hurry = time.Now().Add(10 * time.Second)
		case <-t.C:
			every := 4 * time.Second
			if ag, _, _, _ := s.dir.Find(machine, sid); time.Now().Before(hurry) || (ag.State != claudestate.Idle && ag.State != claudestate.Sleeping) {
				every = time.Second
			}
			if time.Since(polled) >= every {
				if poll() != nil {
					return
				}
				polled = time.Now()
			}
			if time.Since(pinged) >= 10*time.Second {
				if _, err := io.WriteString(w, ": ping\n\n"); err != nil {
					return
				}
				fl.Flush()
				pinged = time.Now()
			}
		}
	}
}

// errNotReached: the request never got to the daemon.
var errNotReached = errors.New("daemon not reached")

var (
	dial = (&net.Dialer{Timeout: 3 * time.Second}).DialContext
	peer = &http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{DialContext: dial, IdleConnTimeout: 30 * time.Second, MaxIdleConnsPerHost: 4}}

	peerOnce = &http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{DialContext: dial, DisableKeepAlives: true}}
)

// call asks a /talk route of the daemon of a machine, this one included.
func (s *Service) call(ctx context.Context, method, machine, sid, what, body string) (int, []byte, error) {
	addr, self, ok := s.dir.Locate(machine)
	if !ok {
		return 0, nil, errNotReached
	}
	req, err := http.NewRequestWithContext(ctx, method, "http://"+addr+"/talk/"+sid+"/"+what, strings.NewReader(body))
	if err != nil {
		return 0, nil, errNotReached
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(talk.Header, talk.ReadToken(s.tokenPath))
	if self {
		rec := &recorder{code: http.StatusOK, header: http.Header{}}
		s.local.ServeHTTP(rec, req)
		return rec.code, rec.body.Bytes(), nil
	}
	// A connection kept open may be dead, which would leave a message in
	// doubt: deliveries always dial.
	c := peer
	if method != "GET" {
		c = peerOnce
	}
	res, err := c.Do(req)
	if err != nil {
		var op *net.OpError
		if errors.As(err, &op) && op.Op == "dial" {
			return 0, nil, errNotReached
		}
		return 0, nil, err
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	return res.StatusCode, b, err
}

// recorder keeps the answer of a local handler in memory.
type recorder struct {
	code   int
	header http.Header
	body   bytes.Buffer
}

func (r *recorder) Header() http.Header         { return r.header }
func (r *recorder) WriteHeader(code int)        { r.code = code }
func (r *recorder) Write(p []byte) (int, error) { return r.body.Write(p) }
