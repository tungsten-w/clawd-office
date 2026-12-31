package office

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// Event is one thing that happened in a launched swarm. The village page
// plays them, live or again later. Words, plans and tasks come from the
// board; the rest (who is awake, reads, writes, thinks) from the
// transcripts of the members, which Claude Code writes as it goes, and the
// engine for the others, in the same form (cmd/clawd-office/seats.go). Their
// reasoning is there as a summary, because the engine asks for it
// (showThinkingSummaries); without it, only that they think.
type Event struct {
	ID    string    `json:"id"`
	T     int64     `json:"t"` // ms
	Kind  string    `json:"k"` // see the constants
	Who   string    `json:"q,omitempty"`
	To    string    `json:"a,omitempty"`
	Text  string    `json:"x,omitempty"`
	N     int       `json:"n,omitempty"` // proposal or task
	Yes   bool      `json:"o,omitempty"`
	End   bool      `json:"fin,omitempty"`
	Tone  string    `json:"ton,omitempty"` // or the mood
	About string    `json:"envers,omitempty"`
	Tasks []NewTask `json:"taches,omitempty"`
	// The debate (CONTRAT.md §8). N is then the number of the track or of
	// the objection.
	Title     string   `json:"titre,omitempty"`
	Sealed    bool     `json:"scelle,omitempty"`
	Criteria  []string `json:"criteres,omitempty"`
	Criterion int      `json:"critere,omitempty"`
	Track     int      `json:"piste,omitempty"`
	Task      int      `json:"tache,omitempty"`
	Plan      int      `json:"plan,omitempty"`
	Position  string   `json:"position,omitempty"`
	Change    string   `json:"change,omitempty"`
	Notes     []Note   `json:"notes,omitempty"`       // of the judge
	Proxy     string   `json:"procuration,omitempty"` // a vote of the clerk, and why (proxy.go)
	Desk      bool     `json:"bureau,omitempty"`      // it left for a desk in the office
}

const (
	evWake    = "reveil"
	evReason  = "reflechit"
	evThought = "pense"
	evNote    = "note" // what it says at the end of its turn
	evTool    = "outil"
	evSay     = "dit"
	evPropose = "propose"
	evVote    = "vote"
	evSettle  = "issue"
	evTake    = "prend"
	evDone    = "finit"
	evClose   = "ferme"
	evFrame   = "cadre"
	evTrack   = "piste"
	evFault   = "panne"
	evJudge   = "juge"
	evOpen    = "ouvre"
	evObject  = "objecte"
	evReply   = "replique"
	evSettled = "clos"
	evHire    = "embauche"
	evFire    = "vire"
)

// feed reads the transcript of one member, only what is new each time.
type feed struct {
	mu     sync.Mutex
	path   string
	off    int64
	calls  map[string]call
	events []Event
	names  map[string]string // tool calls waiting for their result
	bad    []badCall
	looked time.Time
}

// badCall is a tool call that failed.
type badCall struct {
	Tool string `json:"tool"`
	Text string `json:"text"`
}

type call struct {
	name string
	in   Request
}

const officeTool = "mcp__clawd-office__"

func (f *feed) read(home, seats, sid, name string) []Event {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.path == "" {
		if time.Since(f.looked) < 2*time.Second {
			return f.events // those of another machine (remote.go)
		}
		f.looked = time.Now()
		l, _ := filepath.Glob(filepath.Join(home, "projects", "*", sid+".jsonl"))
		if p := filepath.Join(seats, sid+".jsonl"); len(l) == 0 && seats != "" {
			if _, err := os.Stat(p); err == nil {
				l = []string{p}
			}
		}
		if len(l) == 0 {
			return f.events
		}
		f.path, f.calls, f.names = l[0], map[string]call{}, map[string]string{}
	}
	h, err := os.Open(f.path)
	if err != nil {
		return f.events
	}
	defer h.Close()
	if st, err := h.Stat(); err != nil || st.Size() <= f.off {
		return f.events
	}
	h.Seek(f.off, io.SeekStart)
	in := bufio.NewReaderSize(h, 1<<16)
	for {
		l, err := in.ReadBytes('\n')
		if err != nil { // the rest of the line comes later
			return f.events
		}
		f.off += int64(len(l))
		f.line(l, name)
	}
}

func (f *feed) line(l []byte, name string) {
	// Most lines are not for us, and some are big.
	if !bytes.Contains(l, []byte(`"type":"user"`)) && !bytes.Contains(l, []byte(`"type":"assistant"`)) {
		return
	}
	var r struct {
		Type    string    `json:"type"`
		UUID    string    `json:"uuid"`
		Time    time.Time `json:"timestamp"`
		Side    bool      `json:"isSidechain"`
		Meta    bool      `json:"isMeta"`
		Message struct {
			Content json.RawMessage `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal(l, &r) != nil || r.Side || r.Meta || r.Type != "user" && r.Type != "assistant" {
		return
	}
	add := func(i int, e Event) {
		e.ID, e.T, e.Who = fmt.Sprint(r.UUID, ".", i), r.Time.UnixMilli(), name
		f.events = append(f.events, e)
	}
	var text string
	if json.Unmarshal(r.Message.Content, &text) == nil {
		if r.Type == "user" {
			add(0, Event{Kind: evWake})
		}
		return
	}
	var parts []struct {
		Type  string          `json:"type"`
		Text  string          `json:"text"`
		Think string          `json:"thinking"`
		ID    string          `json:"id"`
		Name  string          `json:"name"`
		Input json.RawMessage `json:"input"`
		For   string          `json:"tool_use_id"`
		Bad   bool            `json:"is_error"`
		Out   json.RawMessage `json:"content"`
	}
	if json.Unmarshal(r.Message.Content, &parts) != nil {
		return
	}
	for i, p := range parts {
		switch p.Type {
		case "thinking":
			add(i, Event{Kind: evReason, Text: strings.TrimSpace(p.Think)})
		case "text":
			if r.Type == "user" {
				add(i, Event{Kind: evWake})
			} else if t := strings.TrimSpace(p.Text); t != "" {
				add(i, Event{Kind: evNote, Text: short(t, 4000)})
			}
		case "tool_use":
			f.names[p.ID] = strings.TrimPrefix(p.Name, officeTool)
			if n, ok := strings.CutPrefix(p.Name, officeTool); ok {
				c := call{name: n}
				json.Unmarshal(p.Input, &c.in)
				f.calls[p.ID] = c
				if n == "lire" || n == "essaim_voir" {
					add(i, Event{Kind: evTool, Tone: "ecoute", Text: map[string]string{"lire": "listens to the others", "essaim_voir": "checks on the swarm"}[n]})
				}
				continue
			}
			tone, t := gesture(p.Name, p.Input)
			add(i, Event{Kind: evTool, Tone: tone, Text: t})
		case "tool_result":
			if p.Bad {
				f.bad = append(f.bad, badCall{f.names[p.For], short(plain(p.Out), 300)})
			}
			delete(f.names, p.For)
			c, ok := f.calls[p.For]
			delete(f.calls, p.For)
			if !ok || p.Bad { // refused: it did not happen
				continue
			}
			switch c.name {
			case "penser":
				add(i, Event{Kind: evThought, Text: short(c.in.Text, 4000), Tone: c.in.Mood})
			case "essaim_voter":
				if c.in.Yes != nil {
					add(i, Event{Kind: evVote, N: c.in.Vote, Yes: *c.in.Yes, Text: short(c.in.Text, 4000)})
				}
			}
		}
	}
}

// plain is the text of a tool result: a string, or a list of parts.
func plain(raw json.RawMessage) string {
	var t string
	if json.Unmarshal(raw, &t) == nil {
		return t
	}
	var l []struct {
		Text string `json:"text"`
	}
	json.Unmarshal(raw, &l)
	for _, p := range l {
		t += p.Text + " "
	}
	return t
}

// gesture says what a tool call looks like from outside.
func gesture(name string, input json.RawMessage) (kind, text string) {
	var in struct {
		File    string `json:"file_path"`
		Path    string `json:"path"`
		Pattern string `json:"pattern"`
		Query   string `json:"query"`
		URL     string `json:"url"`
		Desc    string `json:"description"`
		Command string `json:"command"`
	}
	json.Unmarshal(input, &in)
	base := ""
	if in.File != "" {
		base = filepath.Base(in.File)
	}
	switch name {
	case "Read":
		return "lit", "reads " + base
	case "Write":
		return "ecrit", "writes " + base
	case "Edit", "NotebookEdit":
		return "ecrit", "edits " + base
	case "Glob", "Grep":
		return "cherche", "searches " + short(in.Pattern, 60)
	case "WebSearch":
		return "web", "searches the web: " + short(in.Query, 80)
	case "WebFetch":
		u, _, _ := strings.Cut(strings.TrimPrefix(strings.TrimPrefix(in.URL, "https://"), "http://"), "/")
		return "web", "visits " + short(u, 60)
	case "Bash":
		if in.Desc == "" {
			in.Desc = in.Command
		}
		return "commande", short(in.Desc, 90)
	}
	return "outil", short(name, 40)
}

// firedAt is when a former member left. Before 2026-12-28 it was not kept:
// the end of the swarm is then the nearest known date.
func (w *Swarm) firedAt(p *Peer) time.Time {
	switch {
	case !p.Fired.IsZero():
		return p.Fired
	case !w.Closed.IsZero():
		return w.Closed.Add(-time.Millisecond)
	}
	return w.Created
}

// history is all that happened in a swarm, in order. s.mu is not held.
func (s *Service) history(sw *Swarm) []Event {
	s.mu.Lock()
	var out []Event
	ms := func(t time.Time) int64 { return t.UnixMilli() }
	peers := append([]*Peer{}, sw.Auto.Peers...)
	peers = append(peers, sw.Auto.Former...)
	names := map[string]string{}
	for _, p := range peers {
		if names[p.Key] == "" { // hired again: its present name
			names[p.Key] = p.Name
		}
	}
	feeds := make([]*feed, len(peers))
	if s.feeds == nil {
		s.feeds = map[string]*feed{}
	}
	for i, p := range peers {
		if s.feeds[p.SID] == nil {
			s.feeds[p.SID] = &feed{}
		}
		feeds[i] = s.feeds[p.SID]
	}
	for _, p := range peers {
		if !p.Hired.IsZero() {
			out = append(out, Event{ID: "h." + p.SID, T: ms(p.Hired), Kind: evHire, Who: p.Name})
		}
	}
	for _, p := range sw.Auto.Former {
		out = append(out, Event{ID: "x." + p.SID, T: ms(sw.firedAt(p)), Kind: evFire, Who: p.Name, Yes: !p.Fired.IsZero(), Desk: p.atDesk()})
	}
	for _, m := range s.st.Messages {
		if m.Created.Before(sw.Created) || (!sw.Closed.IsZero() && m.Created.After(sw.Closed)) {
			continue
		}
		if m.Objection != 0 { // a copy: the register tells it better
			continue
		}
		if m.To == "essaim:"+sw.Name || names[m.From] != "" && (names[m.To] != "" || m.To == toUser) {
			e := Event{ID: "m." + m.ID, T: ms(m.Created), Kind: evSay, Who: names[m.From], Text: m.Text, Tone: m.Tone, About: m.About}
			if n := names[m.To]; n != "" {
				e.To = n
			} else if m.To == toUser {
				e.About = m.ToName
			}
			out = append(out, e)
		}
	}
	type key struct {
		n   int
		who string
	}
	own := map[key]Event{} // the last vote of each, as the board has it: it comes
	// first, the transcript follows, with those it changed since
	for _, p := range sw.Proposals {
		out = append(out, Event{ID: fmt.Sprint("p.", p.ID), T: ms(p.Created), Kind: evPropose, Who: p.ByName, N: p.ID, Text: p.Text, End: p.End, Tasks: p.Tasks, Track: p.Track})
		last := p.Created
		for k, v := range p.Votes {
			at := v.At
			if at.IsZero() {
				at = p.Created
			}
			if at.After(last) {
				last = at
			}
			if k != p.By && v.Proxy == "" {
				own[key{p.ID, v.Name}] = Event{T: ms(at), Kind: evVote, Who: v.Name, N: p.ID, Yes: v.Yes, Text: v.Why}
			}
		}
		for k, x := range p.Proxies { // stays there if the member voted itself later
			if x.State == proxyVoted && names[k] != "" {
				out = append(out, Event{ID: fmt.Sprint("v.", p.ID, ".", names[k], ".p"), T: ms(x.At), Kind: evVote, Who: names[k], N: p.ID, Yes: x.Yes, Text: x.Why, Proxy: x.Reason})
			}
		}
		if p.Status != "" {
			at := p.Settled
			if at.IsZero() {
				at = last
			}
			out = append(out, Event{ID: fmt.Sprint("s.", p.ID), T: ms(at) + 1, Kind: evSettle, N: p.ID, Text: p.Status, Yes: p.Status == "adoptée", End: p.End})
		}
	}
	for _, t := range sw.Tasks {
		if !t.Taken.IsZero() {
			out = append(out, Event{ID: fmt.Sprint("t.", t.ID, ".", ms(t.Taken)), T: ms(t.Taken), Kind: evTake, Who: t.ByName, N: t.ID, Text: t.Text})
		}
		if !t.Done.IsZero() {
			out = append(out, Event{ID: fmt.Sprint("d.", t.ID), T: ms(t.Done), Kind: evDone, Who: t.ByName, N: t.ID, Text: t.Result})
		}
	}
	out = append(out, sw.debateEvents()...)
	out = append(out, sw.judgeEvents()...)
	if !sw.Closed.IsZero() {
		out = append(out, Event{ID: "f", T: ms(sw.Closed) + 2, Kind: evClose, Yes: !sw.stopped()})
	}
	closed := !sw.Closed.IsZero()
	s.mu.Unlock()
	s.fetch(sw, closed, peers, feeds)

	lastVote := map[int]int64{}
	voteID := func(e Event, k int) string { return fmt.Sprint("v.", e.N, ".", e.Who, ".", k) }
	for i, p := range peers {
		nth := map[int]int{}
		for _, e := range feeds[i].read(s.Claude, s.Seats, p.SID, p.Name) {
			if e.Kind == evVote {
				e.ID = voteID(e, nth[e.N])
				nth[e.N]++
				lastVote[e.N] = max(lastVote[e.N], e.T)
				if k := (key{e.N, e.Who}); own[k].T <= e.T {
					delete(own, k)
				}
			}
			out = append(out, e)
		}
		for k, e := range own {
			if k.who == p.Name {
				e.ID = voteID(e, nth[k.n])
				lastVote[k.n] = max(lastVote[k.n], e.T)
				out = append(out, e)
			}
		}
	}
	for i := range out { // a result never shows before the vote that made it
		if out[i].Kind == evSettle && out[i].Text != "remplacée" {
			out[i].T = max(out[i].T, lastVote[out[i].N]+1)
		}
		if out[i].Kind == evClose {
			for _, t := range lastVote {
				out[i].T = max(out[i].T, t+2)
			}
		}
	}
	slices.SortStableFunc(out, func(a, b Event) int { return int(a.T - b.T) })
	return out
}

// debateEvents is what the board knows of the framing, the tracks and the
// register. A sealed track gives neither its title nor its text.
func (w *Swarm) debateEvents() (out []Event) {
	a := w.Auto
	ms := func(t time.Time) int64 { return t.UnixMilli() }
	if a.Understood != "" { // it has no date of its own: just before the first track
		framer := w.Members[a.Framer]
		for _, p := range a.Former {
			if p.Key == a.Framer {
				framer = p.Name
				break
			}
		}
		at := ms(w.Created) + 1
		for i, t := range a.Tracks {
			if x := ms(t.At) - 1; i == 0 || x < at {
				at = x
			}
		}
		if !a.Opened.IsZero() {
			at = min(at, ms(a.Opened)-1)
		}
		out = append(out, Event{ID: "k.1", T: max(at, ms(w.Created)+1), Kind: evFrame, Who: framer, Text: a.Understood, Criteria: a.Criteria})
	}
	for _, t := range a.Tracks {
		first := a.Opened.IsZero() || !t.At.After(a.Opened)
		if first || t.Rev > 0 {
			at := t.At
			if !first { // rewritten since: its first date is lost
				at = a.Opened
			}
			out = append(out, Event{ID: fmt.Sprintf("r.%d.s", t.ID), T: ms(at), Kind: evTrack, Who: t.ByName, N: t.ID, Sealed: true})
		}
		if !a.Opened.IsZero() {
			at := t.At
			if first {
				at = a.Opened
			}
			out = append(out, Event{ID: fmt.Sprintf("r.%d.%d", t.ID, t.Rev), T: ms(at) + 1, Kind: evTrack, Who: t.ByName, N: t.ID, Title: t.Title, Text: t.Text})
		}
	}
	if !a.Opened.IsZero() {
		out = append(out, Event{ID: "ouvre", T: ms(a.Opened), Kind: evOpen, N: len(a.Tracks)})
	}
	for _, o := range a.Objections {
		about := Event{N: o.ID, Criterion: o.Criterion, Track: o.Track, Task: o.Task, Plan: o.Proposal}
		if o.Kind != "vote" { // a vote against already shows as a vote
			e := about
			e.ID, e.T, e.Kind, e.Who, e.To, e.Text = fmt.Sprint("o.", o.ID), ms(o.Created), evObject, o.ByName, o.ToName, o.Text
			out = append(out, e)
		}
		for i, r := range o.Replies {
			e := about
			e.ID, e.T, e.Kind, e.Who, e.To = fmt.Sprintf("o.%d.%d", o.ID, i+1), ms(r.At), evReply, r.ByName, o.ByName
			if r.By == o.By {
				e.To = o.ToName
			}
			e.Position, e.Text, e.Change = r.Position, r.Text, r.Change
			out = append(out, e)
		}
		if o.Turn == "" && !o.Closed.IsZero() {
			e := about
			e.ID, e.T, e.Kind, e.Who, e.To, e.Text = fmt.Sprintf("o.%d.f.%d", o.ID, ms(o.Closed)), ms(o.Closed), evSettled, o.ByName, o.ToName, o.State
			out = append(out, e)
		}
	}
	return out
}

// picture is the state of a swarm for the page. s.mu is held, and the
// result is encoded before it is released.
func (s *Service) picture(sw *Swarm) map[string]any {
	a := sw.Auto
	type peer struct {
		Name    string `json:"nom"`
		Angle   string `json:"angle"`
		SID     string `json:"sid"`
		Turns   int    `json:"tours"`
		Awake   bool   `json:"eveille"`
		Hired   int64  `json:"embauche,omitempty"` // ms
		Fired   int64  `json:"vire,omitempty"`
		Level   int    `json:"etoiles,omitempty"`
		Model   string `json:"modele,omitempty"`
		Look    string `json:"look,omitempty"`
		Rests   bool   `json:"repos,omitempty"`
		Machine string `json:"machine,omitempty"`
		Lost    bool   `json:"perdu,omitempty"` // its machine does not answer
		Desk    bool   `json:"bureau,omitempty"`
	}
	on := func(p *Peer) string { return strings.TrimSuffix(p.provider()+" · "+a.model(p), " · ") }
	date := func(t time.Time) int64 {
		if t.IsZero() {
			return 0
		}
		return t.UnixMilli()
	}
	peers, former := []peer{}, []peer{}
	for _, p := range a.Peers {
		peers = append(peers, peer{p.Name, p.Angle, p.SID, p.Turns, p.Running && sw.Closed.IsZero(), date(p.Hired), 0, p.Level, on(p), p.look(), p.Resting, machineOf(p), p.Away == outOffline, false})
	}
	for _, p := range a.Former {
		former = append(former, peer{p.Name, p.Angle, p.SID, p.Turns, false, date(p.Hired), date(sw.firedAt(p)), p.Level, on(p), p.look(), false, machineOf(p), false, p.atDesk()})
	}
	tasks := []map[string]any{}
	for _, t := range sw.Tasks {
		tasks = append(tasks, map[string]any{"n": t.ID, "texte": t.Text, "apres": t.After})
	}
	backs := map[int]int{}
	for _, p := range a.Peers {
		if p.Backs > 0 {
			backs[p.Backs]++
		}
	}
	tracks := []map[string]any{}
	for _, t := range a.Tracks {
		if sw.sealed() {
			tracks = append(tracks, map[string]any{"n": t.ID, "q": t.ByName})
		} else {
			tracks = append(tracks, map[string]any{"n": t.ID, "q": t.ByName, "titre": t.Title, "soutiens": backs[t.ID]})
		}
	}
	// What each vote needs: a rejected end may have been held to another
	// threshold than today's, so it is left out.
	n := len(sw.Members)
	needs := map[int][2]int{}
	for _, p := range sw.Proposals {
		if m := len(sw.Members) - sw.silent(p); p.Status == "" || p.Status == "adoptée" || !p.End {
			needs[p.ID] = [2]int{sw.need(p, m), m}
		}
	}
	count := map[string]int{"ouvertes": 0, "repondues": 0, "concedees": 0, "retirees": 0, "maintenues": 0, "sans_reponse": 0, "hors_temps": 0}
	names := map[string]string{stOpen: "ouvertes", stRejoined: "ouvertes", stAnswered: "repondues", stConceded: "concedees", stWithdrawn: "retirees", stKept: "maintenues", stNoAnswer: "sans_reponse", stLate: "hors_temps"}
	for _, o := range a.Objections {
		count[names[o.State]]++
	}
	why := ""
	if a.Judge != nil {
		why = a.Judge.Error
	}
	return map[string]any{"juge": sw.judgeState(), "juge_erreur": why, "pannes": a.Faults, "nom": sw.Name, "but": sw.Goal, "debut": sw.Created.UnixMilli(), "membres": peers, "anciens": former, "taches": tasks, "machine": a.Machine, "machines": sw.machines(),
		"modele": a.Model, "tours": a.Turns, "max": a.Max, "cout": a.Cost, "pause": a.Paused, "attente": a.Why, "dossier": a.Dir,
		"fini": !sw.Closed.IsZero(), "perdu": sw.Closed.IsZero() && !a.Paused && time.Since(a.Beat) > time.Minute,
		"debat": a.fresh(), "compris": a.Understood, "criteres": a.Criteria, "scelle": sw.sealed(), "pistes": tracks, "boucle": a.loop(), "sterile": a.Barren,
		"depense":       map[string]int{"debat": a.Spent["debat"], "vote": a.Spent["vote"], "travail": a.Spent["travail"]},
		"plafond_debat": a.debateCap(), "seuils": map[string]int{"plan": planNeed(n), "fin": sw.endNeed(n)}, "besoins": needs, "objections": count, "verdict": sw.verdict(backs)}
}

// verdict sums up a swarm whose end was adopted, nil before.
func (w *Swarm) verdict(backs map[int]int) map[string]any {
	var end, plan *Proposal
	fixes := []map[string]any{} // the plans that corrected it
	for _, p := range w.Proposals {
		if p.Status != "adoptée" {
			continue
		}
		if p.End {
			end = p
		} else if plan == nil && p.Track > 0 { // the first one: it won the debate
			plan = p
		} else if plan != nil {
			fixes = append(fixes, map[string]any{"n": p.ID, "x": p.Text})
		}
	}
	if end == nil {
		return nil
	}
	a := w.Auto
	v := map[string]any{"reponse": end.Text, "bilan": end.Report}
	if plan != nil { // each began behind its own track
		v["piste"], v["pourquoi"], v["avant"], v["apres"] = plan.Track, plan.Text, 1, backs[plan.Track]
	}
	moves, left := []map[string]any{}, []map[string]any{}
	for _, o := range a.Objections {
		for _, r := range o.Replies {
			if r.Change != "" && (r.Position == "concede" || r.Position == "accepte") {
				moves = append(moves, map[string]any{"q": r.ByName, "n": o.ID, "change": r.Change})
			}
		}
		if o.State == stKept || o.State == stNoAnswer || o.State == stLate {
			left = append(left, map[string]any{"n": o.ID, "q": o.ByName, "a": o.ToName, "x": o.Text, "etat": o.State})
		}
	}
	v["bascules"], v["conteste"], v["correctifs"] = moves, left, fixes
	return v
}

// live streams a swarm: its state when it changes, and its events.
func (s *Service) live(w http.ResponseWriter, r *http.Request, sw *Swarm) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "no streaming", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	push := func(name string, v any) bool {
		b, _ := json.Marshal(v)
		_, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", name, b)
		fl.Flush()
		return err == nil
	}
	sent, was, first := map[string]bool{}, "", true
	ping := time.Now()
	t := time.NewTicker(600 * time.Millisecond)
	defer t.Stop()
	for {
		s.mu.Lock()
		st, _ := json.Marshal(s.picture(sw))
		s.mu.Unlock()
		if string(st) != was {
			was = string(st)
			if !push("etat", json.RawMessage(st)) {
				return
			}
		}
		more := []Event{}
		for _, e := range s.history(sw) {
			if !sent[e.ID] {
				sent[e.ID] = true
				more = append(more, e)
			}
		}
		if len(more) > 0 || first {
			first = false
			if !push("suite", more) {
				return
			}
		}
		if time.Since(ping) > 10*time.Second {
			ping = time.Now()
			if _, err := io.WriteString(w, ": ping\n\n"); err != nil {
				return
			}
			fl.Flush()
		}
		select {
		case <-r.Context().Done():
			return
		case <-t.C:
		}
	}
}
