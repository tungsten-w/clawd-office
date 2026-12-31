package office

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

// The user moves a session to another machine: "Move to…".
//
//	POST /office/moves        {"key","to","dir"} -> move
//	GET  /office/moves/{id}   move
//
// Everything that can be checked is checked before the session is closed. It
// is closed before its conversation is read, so that it never runs twice, and
// it opens again where it was if the other machine does not take it. What it
// leaves behind is never deleted. See internal/talk/move.go for what the two
// machines do; they must be machines of the mesh, and have the shared token.

type move struct {
	ID    string `json:"id"`
	Key   string `json:"key"`
	Name  string `json:"name"`
	From  string `json:"from"`
	To    string `json:"to"`
	Dir   string `json:"dir"`
	Step  string `json:"step"` // checking, closing, copying, opening, done or failed
	Why   string `json:"why,omitempty"`
	Back  bool   `json:"back,omitempty"`  // failed, and open again where it was
	Tmux  string `json:"tmux,omitempty"`  // where it opens
	Trust bool   `json:"trust,omitempty"` // it asks whether to trust the folder
	ended time.Time
}

type moves struct {
	mu   sync.Mutex
	list []*move
}

const (
	movesKept = 30 * time.Minute
	closeTime = 5 * time.Minute // Codex takes more than a minute with subagents
)

var (
	movable  = regexp.MustCompile(`^(codex-)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
	openWait = 90 * time.Second
	// The token only goes to the address of the machine that was chosen: no
	// proxy, and no other address on its word.
	moveHTTP = &http.Client{
		Transport:     &http.Transport{DialContext: (&net.Dialer{Timeout: 3 * time.Second}).DialContext, IdleConnTimeout: 30 * time.Second},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
)

func (s *Service) registerMoves(mux *http.ServeMux, guard func(http.HandlerFunc) http.HandlerFunc, reply func(http.ResponseWriter, any)) {
	mux.HandleFunc("POST /office/moves", guard(func(w http.ResponseWriter, r *http.Request) {
		var q struct{ Key, To, Dir string }
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&q) != nil {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		m, err := s.startMove(q.Key, q.To, q.Dir)
		if err != nil {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		log.Printf("move: %s to %s, asked by %s", m.Key, m.To, r.RemoteAddr)
		reply(w, m)
	}))
	mux.HandleFunc("GET /office/moves/{id}", guard(func(w http.ResponseWriter, r *http.Request) {
		s.moves.mu.Lock()
		defer s.moves.mu.Unlock()
		for _, m := range s.moves.list {
			if m.ID == r.PathValue("id") {
				reply(w, *m)
				return
			}
		}
		http.Error(w, "this server has restarted since: look for the agent on both machines, or in Former agents", http.StatusNotFound)
	}))
}

// mayMove says why a session cannot leave now.
func (s *Service) mayMove(key string) (Agent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, a := range s.agents() {
		if a.Key != key {
			continue
		}
		switch {
		case a.swarm != "":
			return a, fmt.Errorf("it is in the swarm “%s”: send it back to its desk first", a.swarm)
		case !movable.MatchString(a.sid) || !slices.Contains([]string{"", "claude", "codex"}, a.Provider):
			return a, errors.New("only Claude Code and Codex can move")
		case a.State != claudestate.Idle && a.State != claudestate.Sleeping && !a.limited:
			return a, errors.New("it is at work or has a question open: wait until it is done, or stop it first")
		}
		// A launched swarm, with its engine, keeps hold of the session: the
		// first case says so. A swarm the agents opened themselves does not;
		// the session stays in it from its new machine (follow).
		for _, w := range s.st.Swarms {
			if w.Auto != nil && w.Closed.IsZero() && w.Members[key] != "" {
				return a, fmt.Errorf("it is in the swarm “%s”: it cannot move now", w.Name)
			}
		}
		return a, nil
	}
	return Agent{}, errors.New("this session is over")
}

func (s *Service) startMove(key, to, dir string) (move, error) {
	a, err := s.mayMove(key)
	if err != nil {
		return move{}, err
	}
	switch {
	case to == a.Machine:
		return move{}, errors.New("it is already on this machine")
	case strings.TrimSpace(dir) == "":
		return move{}, errors.New("choose its folder there")
	}
	if err := s.onMesh(to); err != nil {
		return move{}, err
	}
	m := &move{ID: newID(), Key: key, Name: a.Name, From: a.Machine, To: to, Dir: dir, Step: "checking"}
	s.moves.mu.Lock()
	defer s.moves.mu.Unlock()
	s.moves.list = slices.DeleteFunc(s.moves.list, func(x *move) bool { return !x.ended.IsZero() && time.Since(x.ended) > movesKept })
	for _, x := range s.moves.list {
		if x.Key == key && x.ended.IsZero() {
			return move{}, errors.New("it is already moving")
		}
	}
	s.moves.list = append(s.moves.list, m)
	go s.carry(m, a)
	return *m, nil
}

func (s *Service) step(m *move, do func()) {
	s.moves.mu.Lock()
	defer s.moves.mu.Unlock()
	do()
	if m.Step == "done" || m.Step == "failed" {
		m.ended = time.Now()
		log.Printf("move: %s to %s: %s %s", m.Key, m.To, m.Step, m.Why)
	}
}

func (s *Service) carry(m *move, a Agent) {
	sid := a.sid
	at := func(step string) { s.step(m, func() { m.Step = step }) }
	fail := func(back bool, err error) {
		s.step(m, func() { m.Step, m.Why, m.Back = "failed", short(err.Error(), 400), back })
	}
	path := "/talk/move/" + sid

	// 1. Nothing is touched yet.
	var can struct {
		Agents []string `json:"agents"`
	}
	if err := s.ask(remoteTime, "GET", m.To, "/talk/move", nil, &can); err != nil {
		fail(true, err)
		return
	}
	var bag talk.Baggage
	if err := s.ask(remoteTime, "GET", m.From, path+"/info", nil, &bag); err != nil {
		fail(true, err)
		return
	}
	if !slices.Contains(can.Agents, bag.Agent) {
		fail(true, fmt.Errorf("%s is not installed on %s", bag.Agent, m.To))
		return
	}
	var f struct {
		Path   string `json:"path"`
		Exists bool   `json:"exists"`
	}
	if err := s.ask(remoteTime, "GET", m.To, "/talk/new/folder?path="+url.QueryEscape(m.Dir), nil, &f); err != nil {
		fail(true, err)
		return
	}
	if !f.Exists {
		fail(true, fmt.Errorf("the folder %s does not exist on %s", short(m.Dir, 200), m.To))
		return
	}

	// 2. It closes, so that it never runs twice.
	if _, err := s.mayMove(m.Key); err != nil {
		fail(true, err)
		return
	}
	at("closing")
	if err := s.ask(closeTime, "POST", m.From, "/talk/"+sid+"/fire", struct{}{}, nil); err != nil && !strings.Contains(err.Error(), "no such live session") {
		fail(true, fmt.Errorf("it did not close, so it did not move: %w", err))
		return
	}

	// From now on, a failure opens it again where it was.
	home := func(err error) {
		q := map[string]any{}
		if bag.Agent == "codex" { // it does not open without a request
			q["prompt"] = "The user wanted to move this session to the machine “" + m.To + "”, but it did not work: you are still on “" + m.From + "”. Do nothing now: wait for the user's next request."
		}
		if e := s.ask(remoteTime, "POST", m.From, "/talk/former/"+sid+"/rehire", q, nil); e != nil && !strings.Contains(e.Error(), "already") {
			fail(false, fmt.Errorf("%w. It could not open again on %s (%v): call it back from Former agents", err, m.From, e))
			return
		}
		fail(true, err)
	}

	// 3. Its conversation, checked on arrival.
	at("copying")
	if err := s.ask(time.Minute, "GET", m.From, path+"/info", nil, &bag); err != nil {
		home(err)
		return
	}
	if err := s.carryFile(m, path, &bag); err != nil {
		home(err)
		return
	}

	// 4. It opens there.
	at("opening")
	var open struct {
		Tmux string `json:"tmux"`
	}
	there := func() { // whatever is there, it is not the one that goes on
		s.ask(remoteTime, "POST", m.To, path+"/gone", map[string]string{"to": m.From}, nil)
	}
	if err := s.ask(30*time.Second, "POST", m.To, path+"/open", map[string]string{"dir": f.Path, "from": m.From, "to": m.To}, &open); err != nil {
		if lost(err) { // it may be opening: a second one must not start
			fail(false, fmt.Errorf("%w. It may have opened there all the same: look on %s first, else call it back on %s from Former agents", err, m.To, m.From))
			return
		}
		home(err)
		return
	}
	s.step(m, func() { m.Tmux = open.Tmux })
	trust := false
	for end := time.Now().Add(openWait); time.Now().Before(end); time.Sleep(time.Second) {
		var st talk.Starting
		if s.ask(remoteTime, "GET", m.To, "/talk/new/"+open.Tmux+"/start", nil, &st) != nil {
			continue
		}
		if st.State == "failed" || st.State == "gone" {
			there()
			home(fmt.Errorf("it did not start on %s: %s", m.To, short(lastLines(st.Screen, 6), 250)))
			return
		}
		if trust = st.State == "trust"; trust || st.State == "ready" {
			break
		}
	}
	if err := s.ask(remoteTime, "POST", m.From, path+"/gone", map[string]string{"to": m.To}, nil); err != nil {
		log.Printf("move: %s does not know that %s left: %v", m.From, sid, err)
	}
	s.step(m, func() { m.Step, m.Trust = "done", trust })
}

func lastLines(t string, n int) string {
	l := strings.Split(strings.TrimSpace(t), "\n")
	return strings.Join(l[max(0, len(l)-n):], " ")
}

// errLost: the machine did not answer, nobody knows what it did.
var errLost = errors.New("is not answering")

func lost(err error) bool { return errors.Is(err, errLost) }

func (s *Service) addrOf(machine string) (string, error) {
	if addr := s.away(machine); addr != "" {
		return addr, nil
	}
	if s.Locate != nil && s.Base != "" {
		if _, self, ok := s.Locate(machine); ok && self {
			return strings.TrimPrefix(s.Base, "http://"), nil
		}
	}
	return "", fmt.Errorf("the machine “%s” is not on the network", short(machine, 64))
}

func (s *Service) request(ctx context.Context, method, machine, path string, body io.Reader) (*http.Request, error) {
	addr, err := s.addrOf(machine)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, "http://"+addr+path, body)
	if err == nil && s.Token != nil {
		req.Header.Set(talk.Header, s.Token())
	}
	return req, err
}

func (s *Service) ask(limit time.Duration, method, machine, path string, in, out any) error {
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	b, _ := json.Marshal(in)
	req, err := s.request(ctx, method, machine, path, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := moveHTTP.Do(req)
	if err != nil {
		return fmt.Errorf("%s %w", machine, errLost)
	}
	defer res.Body.Close()
	if err := answered(machine, res); err != nil || out == nil {
		return err
	}
	if json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(out) != nil {
		return fmt.Errorf("%s gave an unreadable answer", machine)
	}
	return nil
}

func answered(machine string, res *http.Response) error {
	if res.StatusCode/100 == 2 {
		return nil
	}
	b, _ := io.ReadAll(io.LimitReader(res.Body, 2<<10))
	text := strings.TrimSpace(string(b))
	switch {
	case res.StatusCode == http.StatusUnauthorized:
		return fmt.Errorf("%s does not have the same token as this server (clawd-office talk-token)", machine)
	case strings.Contains(text, "page not found"), res.StatusCode == http.StatusMethodNotAllowed:
		return fmt.Errorf("clawd-office is too old on %s: update it", machine)
	}
	return fmt.Errorf("%s: %s", machine, text)
}

// carryFile passes the conversation from one machine to the other. It is not
// written on this one.
func (s *Service) carryFile(m *move, path string, bag *talk.Baggage) error {
	if bag.Sum == "" {
		return fmt.Errorf("%s: this session is still open", m.From)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	req, err := s.request(ctx, "GET", m.From, path+"/file", nil)
	if err != nil {
		return err
	}
	res, err := moveHTTP.Do(req)
	if err != nil {
		return fmt.Errorf("%s %w", m.From, errLost)
	}
	defer res.Body.Close()
	if err := answered(m.From, res); err != nil {
		return err
	}
	q := url.Values{"agent": {bag.Agent}, "name": {bag.Name}}
	put, err := s.request(ctx, "POST", m.To, path+"/file?"+q.Encode(), io.LimitReader(res.Body, bag.Size+1))
	if err != nil {
		return err
	}
	put.ContentLength = bag.Size
	put.Header.Set(talk.SumHeader, bag.Sum)
	put.Header.Set("Content-Type", "application/octet-stream")
	got, err := moveHTTP.Do(put)
	if err != nil {
		return fmt.Errorf("the conversation did not reach %s", m.To)
	}
	defer got.Body.Close()
	return answered(m.To, got)
}
