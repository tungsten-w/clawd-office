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
}

type staffingView struct {
	Roster []string       `json:"roster"`
	Ranked []contribution `json:"ranked"`
	Hire   int            `json:"hire"`
	Remove int            `json:"remove"`
}

func (w *Swarm) staffing() staffingView {
	a := w.Auto
	v := staffingView{Hire: maxPeers - len(a.Peers)}
	for _, p := range a.Peers {
		v.Roster = append(v.Roster, p.Key)
		c := contribution{Key: p.Key, Name: p.Name, Turns: p.Turns}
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
			_, voted := plan.Votes[p.Key]
			if plan.Status == "" && (plan.By == p.Key || voted) {
				c.Protected = "Open ballot"
			}
			if plan.Status == "adoptée" && plan.By == p.Key {
				c.Plans++
			}
			if voted && plan.By != p.Key {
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
	if q.Hire < 0 || q.Remove < 0 || (q.Hire > 0) == (q.Remove > 0) || q.Hire > v.Hire || q.Remove > v.Remove || len(q.Selected) != q.Remove {
		return errors.New("Choose a valid number of agents to hire or fire. Protected agents cannot be fired.")
	}
	for i, k := range q.Selected {
		if v.Ranked[i].Key != k {
			return errRosterChanged
		}
	}
	a := w.Auto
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
