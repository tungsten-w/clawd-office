package office

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

// A member that leaves its swarm goes home, or back to a desk in the office:
// the same conversation, with all that it did. One that the user had lent to
// the swarm has never left its own; one born in the swarm gets a terminal.
const (
	toDesk = "desk"
	toHome = "home"
)

// departure is what is still to do for a member that left.
type departure struct {
	To    string    `json:"to"`
	State string    `json:"state"` // "", done or failed
	Why   string    `json:"why,omitempty"`
	Since time.Time `json:"since"`
}

const (
	stGone     = "done"
	stStuck    = "failed"
	deskWithin = 3 * time.Minute // its turn is cut first, by an engine that may be slow
)

var deskEvery = 2 * time.Second // a variable for the tests

// seatID is the name of a conversation of a swarm for the daemon that has it.
func (p *Peer) seatID() string {
	switch p.provider() {
	case "codex":
		return talk.SeatPrefix + p.SID // only its machine knows the thread
	case "opencode":
		return "ses_" + strings.ReplaceAll(p.SID, "-", "")
	}
	return p.SID
}

// dismiss takes members out, at work or not, and sends them where the user
// says. s.mu is held.
func (s *Service) dismiss(w *Swarm, keys []string, to string) error {
	var out []*Peer
	for _, k := range keys {
		p := w.peer(k)
		if p == nil {
			return errRosterChanged
		}
		for _, o := range out {
			if o == p {
				return errRosterChanged
			}
		}
		if to == toDesk && !p.Deployed && p.Turns == 0 {
			return fmt.Errorf("%s has not done anything yet: it has nothing to bring back to a desk", p.Name)
		}
		out = append(out, p)
	}
	if len(w.Auto.Peers)-len(out) < minPeers {
		return fmt.Errorf("“%s” needs %d agents: hire another one first, or stop the swarm", w.Name, minPeers)
	}
	for _, p := range out {
		d := &departure{To: to, Since: time.Now()}
		if p.Deployed == (to == toDesk) { // nothing to open nor to close
			d.State = stGone
		}
		if err := s.expel(w, p, d); err != nil {
			return err
		}
		s.sendOff(w, w.Auto.Former[len(w.Auto.Former)-1])
	}
	return nil
}

// sendOff finishes a departure, without holding up the user. s.mu is held.
func (s *Service) sendOff(w *Swarm, p *Peer) {
	d := p.Departure
	if d == nil || d.State != "" {
		return
	}
	if s.Talk == nil {
		d.State, d.Why = stStuck, "this server cannot reach the sessions"
		return
	}
	machine, sid, _ := strings.Cut(p.Key, "/")
	path, body := sid+"/fire", []byte("{}")
	if d.To == toDesk {
		path = "former/" + p.seatID() + "/rehire"
		q := map[string]any{"trust": true} // the folder it has worked in all along
		if p.provider() == "codex" {       // it does not open without a request
			q["prompt"] = "You have left the swarm “" + w.Name + "” and are back at your own desk. Keep in mind all that you did. Do nothing now: wait for the user's next request."
		}
		body, _ = json.Marshal(q)
	}
	desk, until := d.To == toDesk, d.Since.Add(deskWithin)
	go func() {
		lost := false // an answer was lost: it may have come back
		for {
			code, text := s.Talk(machine, path, body)
			has := func(t string) bool { return strings.Contains(text, t) }
			late := time.Now().After(until)
			switch {
			case code/100 == 2,
				!desk && has("no such live session"),
				desk && has("on its way back"),
				desk && has("already here") && (lost || late):
				s.sentOff(d, stGone, "")
				return
			case has("page not found"):
				s.sentOff(d, stStuck, "clawd-office is too old on "+machine)
				return
			case !late && desk && (has("already here") || has("still ")): // its last turn is ending
			case !late && has("unknown machine"): // this server has just started
			case !late && code == http.StatusBadGateway:
				lost = true
			default:
				s.sentOff(d, stStuck, text)
				return
			}
			time.Sleep(deskEvery)
		}
	}()
}

func (s *Service) sentOff(d *departure, state, why string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d.State, d.Why = state, short(why, 300)
	s.save()
}

// ResumeDepartures goes on with those that a restart cut.
func (s *Service) ResumeDepartures() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, w := range s.st.Swarms {
		if w.Auto == nil {
			continue
		}
		for _, p := range w.Auto.Former {
			if p.Departure != nil && p.Departure.State == "" {
				p.Departure.Since = time.Now()
				s.sendOff(w, p)
			}
		}
	}
}

// LocalTalk asks the daemons through the routes of this server, which know
// where each machine is.
func LocalTalk(h http.Handler, token func() string) func(machine, path string, body []byte) (int, string) {
	return func(machine, path string, body []byte) (int, string) {
		r, err := http.NewRequest("POST", "http://office/mesh/talk/"+machine+"/"+path, bytes.NewReader(body))
		if err != nil {
			return 0, err.Error()
		}
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set(talk.Header, token())
		rec := &heard{code: http.StatusOK, header: http.Header{}}
		h.ServeHTTP(rec, r)
		return rec.code, strings.TrimSpace(rec.String())
	}
}

type heard struct {
	bytes.Buffer
	code   int
	header http.Header
}

func (a *heard) Header() http.Header  { return a.header }
func (a *heard) WriteHeader(code int) { a.code = code }

func (p *Peer) atDesk() bool { return p.Departure != nil && p.Departure.To == toDesk }
