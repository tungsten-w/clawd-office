package office

import (
	"cmp"
	"fmt"
	"slices"
	"strings"
)

// The problems a swarm met, each with what was done about it. Everything comes
// from what was recorded: no solution is guessed.

const (
	solved   = "solved"
	partly   = "partly"
	unsolved = "open"
)

// Problem of a swarm. The numbers point to its entries, 0: none.
type Problem struct {
	Kind       string `json:"kind"` // objection, vote, criterion, harness
	Text       string `json:"text"`
	By         string `json:"by,omitempty"`
	Solution   string `json:"solution,omitempty"` // "": none recorded
	SolutionBy string `json:"solution_by,omitempty"`
	Status     string `json:"status"`
	Note       string `json:"note,omitempty"` // why this status
	Objection  int    `json:"objection,omitempty"`
	Proposal   int    `json:"proposal,omitempty"`
	Next       int    `json:"next,omitempty"` // the proposal adopted after it
	Task       int    `json:"task,omitempty"`
	Track      int    `json:"track,omitempty"`
	Criterion  int    `json:"criterion,omitempty"`
	Times      int    `json:"times,omitempty"`
}

// problems of the swarm, the open ones first.
func (w *Swarm) problems() []Problem {
	out := []Problem{}
	met := map[int]bool{} // criteria, in the end that was voted
	for _, p := range w.Proposals {
		if p.End && p.Status == "adoptée" {
			for _, c := range p.Report {
				met[c.Criterion] = c.State == "atteint"
			}
		}
	}
	if w.Auto != nil {
		for _, o := range w.Auto.Objections {
			out = append(out, w.objected(o, met))
		}
	}
	for _, p := range w.Proposals {
		if x, ok := w.refused(p); ok {
			out = append(out, x)
		}
	}
	out = append(out, w.missed()...)
	if w.Auto != nil {
		for _, f := range w.Auto.Faults {
			out = append(out, Problem{Kind: "harness", Text: f.Text, By: cmp.Or(f.Who, "The office"), Status: unsolved, Times: f.N})
		}
	}
	rank := map[string]int{unsolved: 0, partly: 1, solved: 2}
	slices.SortStableFunc(out, func(x, y Problem) int { return rank[x.Status] - rank[y.Status] })
	return out
}

// objected reads an entry of the register. Closed does not mean solved:
//   - retiree: its author was convinced, and wrote what that changes;
//   - concedee: the target agreed and wrote what changes. In the debate, this
//     changes the idea itself. After a vote against, its author may not have
//     come round. On a task (critique), it promises a correction that nothing
//     records as done;
//   - maintenue, sans_reponse, hors_temps: closed without an agreement.
func (w *Swarm) objected(o *Objection, met map[int]bool) Problem {
	x := Problem{Kind: "objection", Text: o.Text, By: o.ByName, Status: unsolved, Objection: o.ID, Proposal: o.Proposal, Task: o.Task, Track: o.Track, Criterion: o.Criterion}
	for _, r := range o.Replies { // the last word that changes something
		if r.Change != "" {
			x.Solution, x.SolutionBy = r.Change, r.ByName
		}
	}
	switch o.State {
	case stWithdrawn:
		x.Status, x.Note = solved, o.ByName+" was convinced and withdrew it."
	case stConceded:
		switch {
		case o.Kind == "debat":
			x.Status, x.Note = solved, o.ToName+" agreed and changed their idea."
		case o.Kind == "vote":
			x.Status, x.Note = partly, o.ToName+" agreed to a change, but "+o.ByName+" never withdrew the objection."
		case o.Criterion > 0 && met[o.Criterion]:
			x.Status, x.Note = solved, fmt.Sprintf("%s agreed to a correction, and criterion %d was then voted as met.", o.ToName, o.Criterion)
		default:
			x.Status, x.Note = partly, o.ToName+" agreed to a correction. Nothing records that it was made."
		}
	case stKept:
		x.Note = "They did not agree: it is still contested."
	case stNoAnswer:
		x.Note = o.ToName + " never answered."
	case stLate:
		x.Note = "The debate ran out of time."
	default:
		x.Note = "Not settled yet."
		if !w.Closed.IsZero() {
			x.Note = "Not settled when the swarm closed."
		}
	}
	if x.Status == unsolved && x.Solution != "" {
		x.Status = partly
	}
	// Voted against, then for the next proposal: that one answered it.
	if o.Kind == "vote" && x.Status != solved && o.Proposal > 0 && o.Proposal <= len(w.Proposals) {
		if n := w.nextAdopted(w.Proposals[o.Proposal-1]); n != nil && ownYes(n, o.By) {
			x.Status, x.Next = solved, n.ID
			x.Note = fmt.Sprintf("%s then voted for proposal %d, which was adopted.", o.ByName, n.ID)
			if x.Solution == "" {
				x.Solution, x.SolutionBy = n.Text, n.ByName
			}
		}
	}
	return x
}

// nextAdopted is the proposal that took the place of p: the first one of the
// same kind adopted after p was turned down.
func (w *Swarm) nextAdopted(p *Proposal) *Proposal {
	if p.Status != "rejetée" && p.Status != "remplacée" {
		return nil
	}
	for _, n := range w.Proposals {
		if n.ID > p.ID && n.End == p.End && n.Status == "adoptée" {
			return n
		}
	}
	return nil
}

func ownYes(p *Proposal, key string) bool {
	v, ok := p.Votes[key]
	return ok && v.Yes && v.Proxy == ""
}

// refused is a proposal that was rejected, or votes against one that the
// register of objections does not hold.
func (w *Swarm) refused(p *Proposal) (Problem, bool) {
	kind := "plan"
	if p.End {
		kind = "end"
	}
	var against, why, names []string
	listed := map[string]bool{}
	if w.Auto != nil {
		for _, o := range w.Auto.Objections {
			if o.Kind == "vote" && o.Proposal == p.ID {
				listed[o.By] = true
			}
		}
	}
	for k, v := range p.Votes {
		if v.Yes {
			continue
		}
		against = append(against, k)
		if p.Status == "rejetée" || !listed[k] {
			names = append(names, v.Name)
			if v.Why != "" {
				why = append(why, v.Name+": "+v.Why)
			}
		}
	}
	slices.Sort(why) // Votes is a map
	slices.Sort(names)
	if p.Status != "rejetée" && len(names) == 0 {
		return Problem{}, false
	}
	x := Problem{Kind: "vote", By: strings.Join(names, ", "), Status: unsolved, Proposal: p.ID}
	switch p.Status {
	case "rejetée":
		x.Text = fmt.Sprintf("Proposal %d (%s) was rejected.", p.ID, kind)
	default:
		x.Text = fmt.Sprintf("Votes against proposal %d (%s).", p.ID, kind)
	}
	if len(why) > 0 {
		x.Text += "\n" + strings.Join(why, "\n")
	}
	n := w.nextAdopted(p)
	switch {
	case n != nil:
		x.Solution, x.SolutionBy, x.Next = n.Text, n.ByName, n.ID
		x.Status, x.Note = partly, fmt.Sprintf("Proposal %d was adopted next, without the votes of all those who were against.", n.ID)
		if len(against) > 0 && !slices.ContainsFunc(against, func(k string) bool { return !ownYes(n, k) }) {
			x.Status, x.Note = solved, fmt.Sprintf("Proposal %d was adopted next, with the votes of those who were against.", n.ID)
		}
	case p.Status == "adoptée":
		x.Note = "The proposal was adopted all the same."
	case p.Status == "":
		x.Note = "The vote is not over."
		if !w.Closed.IsZero() {
			x.Note = "The vote was not over when the swarm closed."
		}
	default:
		x.Note = "No other proposal was adopted after it."
	}
	return x, true
}

// missed are the criteria that a report of the end did not call met.
func (w *Swarm) missed() (out []Problem) {
	type last struct {
		Check
		p *Proposal
	}
	bad, now := map[int]last{}, map[int]last{}
	var order []int
	for _, p := range w.Proposals {
		for _, c := range p.Report {
			now[c.Criterion] = last{c, p}
			if c.State != "atteint" {
				if _, ok := bad[c.Criterion]; !ok {
					order = append(order, c.Criterion)
				}
				bad[c.Criterion] = last{c, p}
			}
		}
	}
	for _, n := range order {
		b, l := bad[n], now[n]
		text := fmt.Sprintf("Criterion %d", n)
		if w.Auto != nil && n > 0 && n <= len(w.Auto.Criteria) {
			text += ": " + w.Auto.Criteria[n-1]
		}
		x := Problem{Kind: "criterion", Text: text + "\n" + b.Proof, By: b.p.ByName, Status: unsolved, Criterion: n, Proposal: b.p.ID, Note: fmt.Sprintf("Not met, says the report of proposal %d.", b.p.ID)}
		if b.State == "partiel" {
			x.Status, x.Note = partly, fmt.Sprintf("Partly met, says the report of proposal %d.", b.p.ID)
		}
		if l.State == "atteint" {
			x.Solution, x.SolutionBy, x.Next = l.Proof, l.p.ByName, l.p.ID
			if l.p.Status == "adoptée" {
				x.Status, x.Note = solved, fmt.Sprintf("Met in the report of proposal %d, which was adopted.", l.p.ID)
			} else {
				x.Status, x.Note = partly, fmt.Sprintf("Met, says the report of proposal %d, but that one was not adopted.", l.p.ID)
			}
		}
		out = append(out, x)
	}
	return out
}
