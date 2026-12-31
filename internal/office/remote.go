package office

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/tungsten-w/clawd-office/internal/talk"
)

// A swarm runs on one machine: its engine, its shared folder and the
// conversations of its members are there. The board stays here, on the web
// server. The daemon of the other machine answers, with the shared token:
//
//	GET  /talk/swarm          -> hostInfo: what a new member can run on there
//	POST /talk/swarm/start    startAsk: starts the engine of a swarm
//	POST /talk/swarm/events   eventsAsk -> eventsReply: what its members did

// Host is the side of the machine where the members run. Every daemon has it.
type Host struct {
	Claude, Seats string // as in Service
	Models        func() []SeatModel
	HasClaude     func() bool // nil: yes
	// Launch starts the engine of a swarm. base is the office it obeys, and
	// machine the name this one has there.
	Launch func(base, machine, swarm string) error

	mu    sync.Mutex
	feeds map[string]*hostFeed
}

type hostFeed struct {
	feed
	asked time.Time
}

// hostInfo: an office only starts an engine that speaks as it does.
type hostInfo struct {
	Version int         `json:"version"`
	Models  []SeatModel `json:"models"`
}

const hostVersion = 2 // 2: one engine for each machine, and a folder kept the same

type startAsk struct {
	Office  string `json:"office"`
	Machine string `json:"machine"`
	Swarm   string `json:"swarm"`
}

// wanted is a member, and how much of it the office already has.
type wanted struct {
	SID    string `json:"sid"`
	Events int    `json:"events"`
	Bad    int    `json:"bad"`
}

type eventsAsk struct {
	Members []wanted `json:"members"`
}

type memberNews struct {
	SID    string    `json:"sid"`
	Events []Event   `json:"events,omitempty"`
	Bad    []badCall `json:"bad,omitempty"`
}

type eventsReply struct {
	Members []memberNews `json:"members"`
	More    bool         `json:"more"` // ask again at once
}

const (
	newsBytes = 2 << 20 // about, in one answer
	feedKept  = time.Hour
)

var (
	seatSID   = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`) // it goes in a path
	machineRe = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)
)

// Register adds the routes. They need the token, even from a trusted device.
func (h *Host) Register(mux *http.ServeMux, tokenPath string) {
	guard := func(f http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			ok, on := talk.Authorized(r, tokenPath)
			switch {
			case !on:
				http.Error(w, "talk disabled on this machine (no talk.token)", http.StatusNotFound)
			case !ok:
				http.Error(w, "bad token", http.StatusUnauthorized)
			default:
				f(w, r)
			}
		}
	}
	reply := func(w http.ResponseWriter, v any) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(v)
	}
	mux.HandleFunc("GET /talk/swarm", guard(func(w http.ResponseWriter, r *http.Request) {
		reply(w, hostInfo{hostVersion, catalogOf(h.Models, h.HasClaude)})
	}))
	mux.HandleFunc("POST /talk/swarm/start", guard(func(w http.ResponseWriter, r *http.Request) {
		var q startAsk
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&q) != nil || !nameRe.MatchString(q.Swarm) || !machineRe.MatchString(q.Machine) {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		// The engine sends the token there: only to the office that asks.
		u, err := url.Parse(q.Office)
		from, _, _ := net.SplitHostPort(r.RemoteAddr)
		if err != nil || u.Scheme != "http" || u.Path != "" || u.User != nil || u.RawQuery != "" || net.ParseIP(from) == nil || !net.ParseIP(from).Equal(net.ParseIP(u.Hostname())) {
			http.Error(w, "the office has another address than the one that asks", http.StatusForbidden)
			return
		}
		if err := h.Launch(q.Office, q.Machine, q.Swarm); err != nil {
			http.Error(w, err.Error(), http.StatusUnprocessableEntity)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("POST /talk/swarm/events", guard(func(w http.ResponseWriter, r *http.Request) {
		var q eventsAsk
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&q) != nil {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		reply(w, h.news(q.Members))
	}))
}

func (h *Host) feed(sid string) *feed {
	h.mu.Lock()
	defer h.mu.Unlock()
	now := time.Now()
	if h.feeds == nil {
		h.feeds = map[string]*hostFeed{}
	}
	if h.feeds[sid] == nil {
		for k, f := range h.feeds { // a new one comes: forget the old ones
			if now.Sub(f.asked) > feedKept {
				delete(h.feeds, k)
			}
		}
		h.feeds[sid] = &hostFeed{}
	}
	h.feeds[sid].asked = now
	return &h.feeds[sid].feed
}

func (h *Host) news(list []wanted) eventsReply {
	out, size := eventsReply{Members: []memberNews{}}, 0
	for _, q := range list {
		if !seatSID.MatchString(q.SID) || q.Events < 0 || q.Bad < 0 {
			continue
		}
		if size > newsBytes {
			out.More = true
			break
		}
		f := h.feed(q.SID)
		f.read(h.Claude, h.Seats, q.SID, "")
		n := memberNews{SID: q.SID}
		f.mu.Lock()
		for i := q.Events; i < len(f.events); i++ {
			if size > newsBytes {
				out.More = true
				break
			}
			n.Events = append(n.Events, f.events[i])
			size += len(f.events[i].Text) + 150
		}
		if q.Bad < len(f.bad) {
			n.Bad = append(n.Bad, f.bad[q.Bad:]...)
		}
		f.mu.Unlock()
		if len(n.Events)+len(n.Bad) > 0 {
			out.Members = append(out.Members, n)
		}
	}
	return out
}

// --- the side of the office

const (
	remoteTime = 11 * time.Second // the other machine may ask its CLIs for their models
	startTime  = 10 * time.Second
	pullTime   = 5 * time.Second
)

var remoteHTTP = &http.Client{Transport: &http.Transport{
	DialContext:     (&net.Dialer{Timeout: 3 * time.Second}).DialContext,
	IdleConnTimeout: 30 * time.Second,
}}

var errTooOld = errors.New("clawd-office is too old there to run a swarm: update it")

// away gives the address of the daemon of another machine; "" for this one
// and for a machine that is not on the network.
func (s *Service) away(machine string) string {
	if s.Locate == nil || machine == "" {
		return ""
	}
	addr, self, ok := s.Locate(machine)
	if self || !ok {
		return ""
	}
	return addr
}

// onMesh says why a swarm cannot go on a machine.
func (s *Service) onMesh(machine string) error {
	for _, m := range s.View().Machines {
		if m.Name == machine {
			if !m.Online {
				return fmt.Errorf("%s is offline", machine)
			}
			if !m.Self && s.away(machine) == "" {
				break
			}
			return nil
		}
	}
	return fmt.Errorf("the machine “%s” is not on the network", short(machine, 64))
}

func (s *Service) call(limit time.Duration, method, machine, path string, in, out any) error {
	addr := s.away(machine)
	if addr == "" {
		return fmt.Errorf("the machine “%s” is not on the network", short(machine, 64))
	}
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	b, _ := json.Marshal(in)
	req, err := http.NewRequestWithContext(ctx, method, "http://"+addr+path, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if s.Token != nil {
		req.Header.Set(talk.Header, s.Token())
	}
	res, err := remoteHTTP.Do(req)
	if err != nil {
		return fmt.Errorf("%s is not answering", machine)
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		b, _ := io.ReadAll(io.LimitReader(res.Body, 2<<10))
		text := strings.TrimSpace(string(b))
		switch {
		case res.StatusCode == http.StatusUnauthorized:
			return fmt.Errorf("%s does not have the same token as this server (clawd-office talk-token)", machine)
		case (res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusMethodNotAllowed) && !strings.HasPrefix(text, "talk disabled"):
			return fmt.Errorf("%s: %w", machine, errTooOld)
		}
		return fmt.Errorf("%s: %s", machine, text)
	}
	if out == nil {
		return nil
	}
	if json.NewDecoder(io.LimitReader(res.Body, 32<<20)).Decode(out) != nil {
		return fmt.Errorf("%s gave an unreadable answer", machine)
	}
	return nil
}

// catalogAt is all that can be seated on a machine, "" for this one. s.mu is
// not held.
func (s *Service) catalogAt(machine string) ([]SeatModel, error) {
	if machine == "" || machine == s.self() {
		return s.catalog(), nil
	}
	if err := s.onMesh(machine); err != nil {
		return nil, err
	}
	var raw json.RawMessage
	if err := s.call(remoteTime, "GET", machine, "/talk/swarm", nil, &raw); err != nil {
		return nil, err
	}
	var h hostInfo
	if json.Unmarshal(raw, &h) != nil || h.Version < hostVersion {
		return nil, fmt.Errorf("%s: %w", machine, errTooOld)
	}
	return catalogOf(func() []SeatModel { return h.Models }, func() bool { return hasClaude(h.Models) }), nil
}

// catalogsAt asks several machines at once.
func (s *Service) catalogsAt(list []string) (map[string][]SeatModel, error) {
	slices.Sort(list)
	list = slices.Compact(list)
	got, errs := make([][]SeatModel, len(list)), make([]error, len(list))
	var wg sync.WaitGroup
	for i, m := range list {
		wg.Go(func() { got[i], errs[i] = s.catalogAt(m) })
	}
	wg.Wait()
	out := map[string][]SeatModel{}
	for i, m := range list {
		if errs[i] != nil {
			return nil, errs[i]
		}
		out[m] = got[i]
	}
	return out, nil
}

// pull is when to ask a machine again what the members of a swarm did.
type pull struct {
	mu   sync.Mutex
	next time.Time
}

// fetch brings here what the members did on the other machines. Without an
// answer the page shows what it already has. s.mu is not held.
func (s *Service) fetch(w *Swarm, closed bool, peers []*Peer, feeds []*feed) {
	type group struct {
		peers []*Peer
		feeds []*feed
	}
	by := map[string]*group{}
	for i, p := range peers {
		if p.Deployed { // the council never reads the session of somebody
			continue
		}
		m := machineOf(p)
		if by[m] == nil {
			by[m] = &group{}
		}
		by[m].peers, by[m].feeds = append(by[m].peers, p), append(by[m].feeds, feeds[i])
	}
	var wg sync.WaitGroup
	for m, g := range by {
		if s.away(m) != "" {
			wg.Go(func() { s.fetchFrom(m, w.id()+"/"+m, closed, g.peers, g.feeds) })
		}
	}
	wg.Wait()
}

func (s *Service) fetchFrom(machine, id string, closed bool, peers []*Peer, feeds []*feed) {
	s.mu.Lock()
	if s.pulls == nil {
		s.pulls = map[string]*pull{}
	}
	p := s.pulls[id]
	if p == nil {
		p = &pull{}
		s.pulls[id] = p
	}
	s.mu.Unlock()
	p.mu.Lock() // the others wait for the same answer
	defer p.mu.Unlock()
	if time.Now().Before(p.next) {
		return
	}
	wait := 1500 * time.Millisecond
	if closed {
		wait = 15 * time.Second
	}
	end := time.Now().Add(pullTime)
	at := map[string]int{}
	for i, x := range peers {
		at[x.SID] = i
	}
	for {
		q := eventsAsk{}
		for i, x := range peers {
			feeds[i].mu.Lock()
			q.Members = append(q.Members, wanted{x.SID, len(feeds[i].events), len(feeds[i].bad)})
			feeds[i].mu.Unlock()
		}
		var re eventsReply
		if err := s.call(pullTime, "POST", machine, "/talk/swarm/events", q, &re); err != nil {
			wait = 10 * time.Second
			break
		}
		for _, n := range re.Members {
			i, ok := at[n.SID]
			if !ok {
				continue
			}
			feeds[i].mu.Lock()
			for _, e := range n.Events {
				e.Who = peers[i].Name
				feeds[i].events = append(feeds[i].events, e)
			}
			feeds[i].bad = append(feeds[i].bad, n.Bad...)
			feeds[i].mu.Unlock()
		}
		if !re.More {
			break
		}
		if time.Now().After(end) { // the rest at the next look
			wait = 0
			break
		}
	}
	p.next = time.Now().Add(wait)
}
