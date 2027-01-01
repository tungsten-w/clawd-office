// Package chat is the server side of the dialogue page: an outbox that
// keeps every message until its agent can take it, and a live stream of one
// conversation. It runs on the web server and reaches the sessions through
// the /talk routes of each machine's daemon.
//
// A message is never delivered twice on its own: the browser names it (id),
// so a repeated request is the same message, and when the answer of a daemon
// is lost the message becomes "unsure" and the user decides.
package chat

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

// Status of a message.
type Status string

const (
	Queued  Status = "queued"  // waiting for its agent, see Why
	Sending Status = "sending" // handed to the daemon, no answer yet
	Sent    Status = "sent"
	Failed  Status = "failed" // not delivered
	Unsure  Status = "unsure" // the answer was lost
)

// Message is one line written by the user.
type Message struct {
	ID      string    `json:"id"`
	Machine string    `json:"machine"`
	SID     string    `json:"sid"`
	Text    string    `json:"text"`
	Status  Status    `json:"status"`
	Why     string    `json:"why,omitempty"`   // offline, starting, question, limit; or an error text
	Forced  time.Time `json:"forced,omitzero"` // the user wants it out whatever the agent is asking
	Created time.Time `json:"created"`
	Sent    time.Time `json:"sent,omitzero"`
}

const (
	maxText   = 30000 // bytes; the daemons accept 64 KiB of JSON
	maxKept   = 500
	maxQueued = 100
	keepSent  = 24 * time.Hour
	keepOther = 7 * 24 * time.Hour
	expire    = 24 * time.Hour // older queued messages would come as a surprise
	goneAfter = 20 * time.Second
	forceFor  = 20 * time.Second
)

// Directory finds sessions in the mesh (mesh.Aggregator).
type Directory interface {
	Find(machine, sid string) (ag mesh.Agent, known, online, found bool)
	Locate(name string) (addr string, self, ok bool)
}

// Service is the outbox and its routes.
type Service struct {
	dir       Directory
	local     http.Handler // /talk routes of this machine
	gate      talk.Gate
	tokenPath string
	path      string // outbox.json
	now       func() time.Time

	mu      sync.Mutex
	msgs    []*Message
	missing map[string]time.Time // session -> not seen since
	busy    map[string]bool      // sessions with a delivery in flight
	subs    map[chan struct{}]struct{}
	wake    chan struct{}
}

// New loads the outbox kept next to the talk token.
func New(dir Directory, local http.Handler, gate talk.Gate) *Service {
	tokenPath := gate.TokenPath
	s := &Service{dir: dir, local: local, gate: gate, tokenPath: tokenPath, now: time.Now,
		missing: map[string]time.Time{}, busy: map[string]bool{},
		subs: map[chan struct{}]struct{}{}, wake: make(chan struct{}, 1)}
	if tokenPath != "" {
		s.path = filepath.Join(filepath.Dir(tokenPath), "outbox.json")
	}
	if b, err := os.ReadFile(s.path); err == nil {
		if json.Unmarshal(b, &s.msgs) != nil {
			s.msgs = nil
			os.Rename(s.path, s.path+".bad") // keep what cannot be read
		}
	}
	for _, m := range s.msgs {
		if m.Status == Sending { // stopped in the middle of a delivery
			m.Status, m.Why = Unsure, ""
		}
	}
	return s
}

// Run delivers messages until ctx is done.
func (s *Service) Run(ctx context.Context) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		s.deliver(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		case <-s.wake:
		}
	}
}

func key(machine, sid string) string { return machine + "/" + sid }

// changed saves and tells the open pages. s.mu is held. An error means the
// messages are not safe on disk.
func (s *Service) changed() error {
	now, kept := s.now(), s.msgs[:0]
	extra := len(s.msgs) - maxKept
	for _, m := range s.msgs {
		done := m.Status != Queued && m.Status != Sending
		age := now.Sub(m.Created)
		if done && (extra > 0 || (m.Status == Sent && age > keepSent) || age > keepOther) {
			extra--
			continue
		}
		kept = append(kept, m)
	}
	clear(s.msgs[len(kept):])
	s.msgs = kept
	for ch := range s.subs {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
	select {
	case s.wake <- struct{}{}:
	default:
	}
	if s.path == "" {
		return nil
	}
	b, err := json.Marshal(s.msgs)
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// hold says why the message cannot leave now ("" if it can), or why it
// never will (dead). s.mu is held.
func (s *Service) hold(m *Message, now time.Time) (why string, dead bool) {
	if now.Sub(m.Created) > expire {
		return "too old: waiting for more than 24 h", true
	}
	ag, known, online, found := s.dir.Find(m.Machine, m.SID)
	k := key(m.Machine, m.SID)
	if !known || !online {
		delete(s.missing, k)
		return "offline", false
	}
	if !found {
		if s.missing[k].IsZero() {
			s.missing[k] = now
		}
		if now.Sub(s.missing[k]) > goneAfter {
			return "this session is over", true
		}
		return "starting", false
	}
	delete(s.missing, k)
	// Later, it would answer some other question.
	if now.Sub(m.Forced) < forceFor {
		return "", false
	}
	// Text pasted on an open question would answer it: Enter picks the
	// highlighted choice, often "Yes".
	if ag.State == claudestate.Waiting {
		return "question", false
	}
	if ag.Limited && ag.LimitResets != nil && now.Before(*ag.LimitResets) {
		return "limit", false
	}
	return "", false
}

// deliver starts the delivery of the oldest waiting message of each session.
func (s *Service) deliver(ctx context.Context) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now, dirty := s.now(), false
	blocked := map[string]string{} // why the message before it waits
	for _, m := range s.msgs {
		k := key(m.Machine, m.SID)
		if m.Status != Queued || s.busy[k] {
			continue
		}
		if why := blocked[k]; why != "" { // keep the order
			if m.Why != why {
				m.Why, dirty = why, true
			}
			continue
		}
		why, dead := s.hold(m, now)
		switch {
		case dead:
			m.Status, m.Why, dirty = Failed, why, true
		case why != "":
			blocked[k] = why
			if m.Why != why {
				m.Why, dirty = why, true
			}
		default:
			m.Status, m.Why, dirty = Sending, "", true
			s.busy[k] = true
			go s.send(ctx, m, m.Machine, m.SID, m.Text)
		}
	}
	if dirty {
		s.changed()
	}
}

func (s *Service) send(ctx context.Context, m *Message, machine, sid, text string) {
	var body strings.Builder
	enc := json.NewEncoder(&body)
	enc.SetEscapeHTML(false) // "<" would take 6 bytes
	enc.Encode(map[string]string{"text": text})
	code, reply, err := s.call(ctx, "POST", machine, sid, "send", body.String())

	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.busy, key(machine, sid))
	switch {
	case errors.Is(err, errNotReached):
		m.Status, m.Why = Queued, "offline" // surely not delivered: try again
	case err != nil || code >= 500:
		m.Status, m.Why = Unsure, strings.TrimSpace(string(reply))
	case code >= 300:
		m.Status, m.Why = Failed, explain(code, string(reply))
	default:
		m.Status, m.Why, m.Sent = Sent, "", s.now()
	}
	retry := m.Status == Queued
	if retry { // no tight loop on a machine that refuses connections
		s.busy[key(machine, sid)] = true
		time.AfterFunc(3*time.Second, func() {
			s.mu.Lock()
			delete(s.busy, key(machine, sid))
			s.mu.Unlock()
		})
	}
	s.changed()
}

// Notice queues a line of clawd-office itself for a session.
func (s *Service) Notice(id, machine, sid, text string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.msgs = append(s.msgs, &Message{ID: id, Machine: machine, SID: sid, Text: text, Status: Queued, Created: s.now()})
	s.changed()
}

func explain(code int, body string) string {
	body = strings.TrimSpace(body)
	switch {
	case strings.Contains(body, "talk disabled"):
		return "talking is turned off on this machine (no talk.token)"
	case strings.HasPrefix(body, "404 page not found"):
		return "clawd-office is too old on this machine: update it to talk to it"
	case strings.Contains(body, "no such live session"):
		return "this session is over"
	case code == http.StatusUnauthorized:
		return "this machine has a different token"
	case strings.Contains(body, "not running in tmux"):
		return "this session is not running in tmux: read-only"
	}
	return body
}

var imageRef = regexp.MustCompile(`(?i)\[Image #\d+\]|🎤 Voice message|/\S*/uploads/[0-9a-f]{8}-\S+\.(?:png|jpe?g|gif|webp|webm|m4a|ogg)`)

// Seen settles unsure messages that did reach the transcript.
func (s *Service) seen(machine, sid string, conv []claudestate.Message) {
	s.mu.Lock()
	defer s.mu.Unlock()
	dirty := false
	for _, m := range s.msgs {
		if m.Status != Unsure || m.Machine != machine || m.SID != sid {
			continue
		}
		for _, c := range conv {
			if c.Role == "user" && !c.Time.Before(m.Created.Add(-5*time.Second)) && sameText(c.Text, m.Text) {
				m.Status, m.Why, m.Sent, dirty = Sent, "", c.Time, true
				break
			}
		}
	}
	if dirty {
		s.changed()
	}
}

// sameText compares two prompts whatever the spacing, on their beginning
// (the transcript feed is trimmed). An uploaded image is a path when sent, and
// "[Image #n]" once the agent has it.
func sameText(a, b string) bool {
	norm := func(s string) string {
		s = imageRef.ReplaceAllString(s, " ")
		r := []rune(strings.Join(strings.Fields(s), " "))
		return string(r[:min(len(r), 200)])
	}
	return norm(a) == norm(b)
}

// list returns copies of the messages of one session, oldest first.
func (s *Service) list(machine, sid string) []Message {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Message{}
	for _, m := range s.msgs {
		if m.Machine == machine && m.SID == sid {
			out = append(out, *m)
		}
	}
	return out
}

func (s *Service) subscribe() (chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	s.mu.Lock()
	s.subs[ch] = struct{}{}
	s.mu.Unlock()
	return ch, func() {
		s.mu.Lock()
		delete(s.subs, ch)
		s.mu.Unlock()
	}
}

func authorized(w http.ResponseWriter, r *http.Request, gate talk.Gate) bool {
	w.Header().Set("Cache-Control", "no-store")
	ok, on := gate.Authorized(r)
	if !on {
		http.Error(w, "talk disabled (no talk.token on the web server)", http.StatusNotFound)
	} else if !ok {
		http.Error(w, "bad token", http.StatusUnauthorized)
	}
	return ok && on
}
