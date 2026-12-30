package office

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"
)

// An agent that needs the user writes to “utilisateur” (dire). The message
// stays pinned on every page until the user answers it or closes it: Read
// then holds toUser.

const toUser = "utilisateur"

func isUser(name string) bool {
	switch strings.ToLower(strings.TrimPrefix(strings.TrimSpace(name), "@")) {
	case toUser, "user", "the user", "l'utilisateur", "l’utilisateur":
		return true
	}
	return false
}

func (m *Message) pinned() bool {
	return m.From != "" && (m.To == toUser || isUser(m.About)) && !slices.Contains(m.Read, toUser)
}

// pin is a pinned message as the pages show it.
type pin struct {
	ID      string    `json:"id"`
	From    string    `json:"from"`
	Name    string    `json:"name"`
	Swarm   string    `json:"swarm,omitempty"`
	Text    string    `json:"text"`
	Tone    string    `json:"tone,omitempty"`
	Created time.Time `json:"created"`
}

// swarmOf is the swarm a message was written from, nil outside of one.
func (s *Service) swarmOf(m *Message) *Swarm {
	for _, w := range slices.Backward(s.st.Swarms) {
		if w.Members[m.From] != "" && !m.Created.Before(w.Created) && (w.Closed.IsZero() || !m.Created.After(w.Closed)) {
			return w
		}
	}
	return nil
}

func (s *Service) pins() []pin {
	out := []pin{}
	for _, m := range s.st.Messages {
		if m.pinned() {
			p := pin{ID: m.ID, From: m.From, Name: m.FromName, Text: m.Text, Tone: m.Tone, Created: m.Created}
			if w := s.swarmOf(m); w != nil {
				p.Swarm = w.Name
			}
			out = append(out, p)
		}
	}
	return out
}

// pinLines tells the members what the user was already told, so that they do
// not all ask the same thing.
func (s *Service) pinLines(w *Swarm) string {
	out := ""
	for _, p := range s.pins() {
		if p.Swarm == w.Name {
			out += fmt.Sprintf("- %s, %s: %s\n", p.Name, p.Created.Local().Format("15:04"), short(p.Text, 300))
		}
	}
	if out != "" {
		out = "\nPinned on the user's screen, no answer yet (do not say it again):\n" + out
	}
	return out
}

// unpin closes a pinned message. An answer goes to the whole swarm when there
// is one that runs, since its members decide together; else to the author.
func (s *Service) unpin(id, answer string) error {
	i := slices.IndexFunc(s.st.Messages, func(m *Message) bool { return m.ID == id && m.pinned() })
	if i < 0 {
		return nil // closed from another page
	}
	m := s.st.Messages[i]
	if answer = strings.TrimSpace(answer); answer != "" {
		to := m.From
		if w := s.swarmOf(m); w != nil && w.Closed.IsZero() {
			to = "essaim:" + w.Name
		}
		r, err := s.post(Agent{Name: "l'utilisateur"}, to, fmt.Sprintf("%s\n\n(in answer to %s: “%s”)", answer, m.FromName, short(m.Text, 200)))
		if err != nil {
			if to == m.From && !slices.ContainsFunc(s.agents(), func(a Agent) bool { return a.Key == to }) {
				return fmt.Errorf("%s is no longer online: nobody would read your answer", m.FromName)
			}
			return err
		}
		r.About = m.FromName
	}
	m.Read = append(m.Read, toUser)
	return s.save()
}

// registerPins adds:
//
//	GET  /office/epingles       what waits for the user
//	POST /office/epingles/{id}  {"texte"}: answers it, or just closes it
func (s *Service) registerPins(mux *http.ServeMux, guard func(http.HandlerFunc) http.HandlerFunc, reply func(http.ResponseWriter, any)) {
	mux.HandleFunc("GET /office/epingles", guard(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		list := s.pins()
		s.mu.Unlock()
		reply(w, list)
	}))
	mux.HandleFunc("POST /office/epingles/{id}", guard(func(w http.ResponseWriter, r *http.Request) {
		q := &Request{}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(q); err != nil && err != io.EOF {
			http.Error(w, "demande illisible", http.StatusBadRequest)
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if err := s.unpin(r.PathValue("id"), q.Text); err != nil {
			http.Error(w, err.Error(), http.StatusUnprocessableEntity)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
}
