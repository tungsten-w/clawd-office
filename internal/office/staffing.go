package office

import (
	"cmp"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// Keep the ranking on the server. An old browser must never remove a
// different set of people from the ones the user reviewed.
type staffingRequest struct {
	Hire     int      `json:"hire"`
	Remove   int      `json:"remove"`
	Roster   []string `json:"roster"`
	Selected []string `json:"selected"`
	Seat     Seats    `json:"seat"` // the model of those hired, by default that of the swarm
	Keys     []string `json:"keys"` // those hired are these open sessions, with their memory
	// To: where those chosen one by one go, desk or home. Without it, only the
	// last of the ranking may go, and their sessions are left as they are.
	To       string `json:"to"`
	catalogs map[string][]SeatModel
}

type contribution struct {
	Key       string `json:"key"`
	Name      string `json:"name"`
	Turns     int    `json:"turns"`
	Tasks     int    `json:"tasks"`
	Plans     int    `json:"plans"`
	Fixes     int    `json:"fixes"`
	Tracks    int    `json:"tracks"`
	Votes     int    `json:"votes"`
	Points    int    `json:"points"`
	Protected string `json:"protected,omitempty"`
	Lent      bool   `json:"lent,omitempty"` // a session of the user, with a desk of its own
}

type staffingView struct {
	Machine  string         `json:"machine"`            // where it runs
	Machines []string       `json:"machines,omitempty"` // where those hired may run
	Sessions []openSession  `json:"sessions,omitempty"` // that may join as they are
	Roster   []string       `json:"roster"`
	Ranked   []contribution `json:"ranked"`
	Hire     int            `json:"hire"`
	Remove   int            `json:"remove"`
	Free     int            `json:"free"` // how many may be chosen one by one
	Left     []leftView     `json:"left,omitempty"`
}

// leftView is what became of a member that was sent somewhere.
type leftView struct {
	Key  string `json:"key"`
	Name string `json:"name"`
	departure
}

// openSession is a session that the user may bring into a swarm that runs.
type openSession struct {
	Key      string `json:"key"`
	Name     string `json:"name"`
	Machine  string `json:"machine"`
	Provider string `json:"provider"`
	Project  string `json:"project,omitempty"`
}

func (s *Service) openSessions() (out []openSession) {
	for _, a := range s.agents() {
		if s.available(a) {
			out = append(out, openSession{a.Key, a.Name, a.Machine, cmp.Or(a.Provider, "claude"), a.Project})
		}
	}
	return out
}

func (w *Swarm) staffing() staffingView {
	a := w.Auto
	v := staffingView{Machine: a.Machine, Hire: maxPeers - len(a.Peers), Free: max(0, len(a.Peers)-minPeers)}
	for _, p := range a.Former {
		if p.Departure != nil {
			v.Left = append(v.Left, leftView{p.Key, p.Name, *p.Departure})
		}
	}
	for _, p := range a.Peers {
		v.Roster = append(v.Roster, p.Key)
		c := contribution{Key: p.Key, Name: p.Name, Turns: p.Turns, Lent: p.Deployed}
		if p.Turns == 0 {
			c.Protected = "No turns yet"
		}
		for _, t := range w.Tasks {
			if t.By != p.Key {
				continue
			}
			if t.Done.IsZero() {
				c.Protected = "Assigned task"
			} else {
				c.Tasks++
			}
		}
		for _, plan := range w.Proposals {
			v, voted := plan.Votes[p.Key]
			if plan.Status == "" && (plan.By == p.Key || voted) {
				c.Protected = "Open ballot"
			}
			if plan.Status == "adoptée" && plan.By == p.Key {
				c.Plans++
			}
			if voted && v.Proxy == "" && plan.By != p.Key {
				c.Votes++
			}
		}
		for _, o := range a.Objections {
			if o.Turn != "" && (o.By == p.Key || o.To == p.Key || o.Turn == p.Key) {
				c.Protected = "Open objection"
			}
			if o.By == p.Key && o.State == stConceded && o.Turn == "" {
				c.Fixes++
			}
		}
		// Do not reveal who submitted a sealed track.
		if !w.sealed() && a.trackOf(p.Key) != nil {
			c.Tracks++
		}
		if p.Running {
			c.Protected = "Working now"
		}
		c.Points = pointsTask*c.Tasks + pointsPlan*c.Plans + pointsFix*c.Fixes + pointsTrack*c.Tracks + pointsVote*c.Votes
		if c.Protected == "" {
			v.Remove++
		}
		v.Ranked = append(v.Ranked, c)
	}
	v.Remove = min(v.Remove, len(a.Peers)-minPeers)
	slices.SortStableFunc(v.Ranked, func(a, b contribution) int {
		if (a.Protected == "") != (b.Protected == "") {
			if a.Protected == "" {
				return -1
			}
			return 1
		}
		// Compare exact points per turn. More opportunities break a tie.
		if d := cmp.Compare(a.Points*max(1, b.Turns), b.Points*max(1, a.Turns)); d != 0 {
			return d
		}
		if d := cmp.Compare(b.Turns, a.Turns); d != 0 {
			return d
		}
		return strings.Compare(a.Name, b.Name)
	})
	return v
}

var errRosterChanged = errors.New("The team or ranking changed. Review the current list and confirm again.")

func (s *Service) resizeSwarm(w *Swarm, q staffingRequest) error {
	v := w.staffing()
	if !slices.Equal(v.Roster, q.Roster) {
		return errRosterChanged
	}
	if q.To != "" {
		if q.To != toDesk && q.To != toHome || q.Hire != 0 || q.Remove < 1 || len(q.Selected) != q.Remove {
			return errors.New("Choose who leaves, and where they go: back to a desk, or out of the office.")
		}
		return s.dismiss(w, q.Selected, q.To)
	}
	if q.Hire < 0 || q.Remove < 0 || (q.Hire > 0) == (q.Remove > 0) || q.Hire > v.Hire || q.Remove > v.Remove || len(q.Selected) != q.Remove {
		return errors.New("Choose a valid number of agents to hire or fire. Protected agents cannot be fired.")
	}
	for i, k := range q.Selected {
		if v.Ranked[i].Key != k {
			return errRosterChanged
		}
	}
	a := w.Auto
	if len(q.Keys) > 0 && len(q.Keys) != q.Hire {
		return errors.New("Choose a valid number of agents to hire or fire. Protected agents cannot be fired.")
	}
	sessions, err := s.selectedAgents(q.Keys, q.Hire)
	if err != nil {
		return err
	}
	seats := []SeatModel{}
	if q.Hire > len(sessions) && q.Seat.Provider != "" {
		q.Seat.Count = q.Hire
		var err error
		if seats, err = seatModels(q.catalogs, a.Machine, []Seats{q.Seat}); err != nil {
			return err
		}
		m := seats[0].machine
		if e := s.engineOf(w, m); !slices.Contains(w.machines(), m) && !s.fresh(e) {
			*e = engineAt{tried: s.now()}
			if !a.Paused { // it waits for us to end, and finds its members
				if err := s.startAt(w.Name, m); err != nil {
					return err
				}
			}
		}
	}
	oldPeers, oldFormer, oldMembers := a.Peers, a.Former, w.Members
	a.Peers = nil
	a.Former = slices.Clone(oldFormer)
	w.Members = maps.Clone(oldMembers)
	used, angles := map[string]bool{}, map[string]bool{}
	for _, p := range oldFormer {
		used[p.Name] = true
	}
	for _, c := range s.st.Careers { // whoever was put out stays out
		used[c.Name] = used[c.Name] || !c.Out.IsZero()
	}
	for _, p := range oldPeers {
		used[p.Name] = true
		if slices.Contains(q.Selected, p.Key) {
			delete(w.Members, p.Key)
			gone := *p // a copy: a save that fails leaves the member as it was
			gone.Fired = s.now()
			a.Former = append(a.Former, &gone)
		} else {
			a.Peers = append(a.Peers, p)
			angles[p.Angle] = true
		}
	}
	// Fill vacant roles with fresh sessions. History is indexed by name.
	for _, role := range cast {
		if q.Hire == 0 {
			break
		}
		if angles[role[1]] {
			continue
		}
		name := role[0]
		for i := 2; used[name]; i++ {
			name = fmt.Sprintf("%s-%d", role[0], i)
		}
		p := &Peer{SID: uuid(), Name: name, Angle: role[1], Hired: s.now()}
		p.Key = a.Machine + "/" + p.SID
		if len(sessions) > 0 {
			p.borrow(sessions[0])
			sessions = sessions[1:]
		} else if len(seats) > 0 {
			p.Key = seats[0].machine + "/" + p.SID
			p.sit(seats[0])
			seats = seats[1:]
		}
		w.Members[p.Key] = p.Name
		a.Peers = append(a.Peers, p)
		q.Hire--
	}
	if err := s.save(); err != nil {
		a.Peers, a.Former, w.Members = oldPeers, oldFormer, oldMembers
		return errors.New("Unable to save the team. No changes were applied.")
	}
	return nil
}
