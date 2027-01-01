package office

import (
	"cmp"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode"
)

// The board forgets a closed swarm after a week. Its archive does not: one
// file per swarm, next to the board, written before the board forgets it and
// again when something changes after the end (the judge).

const archiveDir = "swarms-history"

// archived is what is kept in memory of a file.
type archived struct {
	sum  [32]byte
	row  Summary
	text string // where the search looks
}

// Summary is a line of the history.
type Summary struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	State   string    `json:"state"`
	Goal    string    `json:"goal"` // its first sentence
	Created time.Time `json:"created"`
	Closed  time.Time `json:"closed,omitzero"`
	Solved  int       `json:"solved"`
	Partly  int       `json:"partly"`
	Open    int       `json:"open"`
}

// id tells apart two swarms of the same name. It is also the name of the file.
func (w *Swarm) id() string {
	safe := strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) || strings.ContainsRune("._-", r) {
			return r
		}
		return '_'
	}, w.Name)
	return w.Created.UTC().Format("20060102T150405.000000000Z") + "-" + safe
}

func (s *Service) archivePath(id string) string {
	return filepath.Join(filepath.Dir(s.Path), archiveDir, id+".json")
}

// loadArchive reads what the archive holds, once, at the start.
func (s *Service) loadArchive() {
	files, _ := filepath.Glob(filepath.Join(filepath.Dir(s.Path), archiveDir, "*.json"))
	for _, f := range files {
		b, err := os.ReadFile(f)
		w := &Swarm{}
		if err == nil {
			err = json.Unmarshal(b, w)
		}
		if err == nil && w.id()+".json" != filepath.Base(f) {
			err = errors.New("its name does not match its content")
		}
		if err != nil {
			log.Printf("office: archive %s skipped: %v", f, err)
			continue
		}
		s.past[w.id()] = newArchived(w, sha256.Sum256(b))
	}
}

func newArchived(w *Swarm, sum [32]byte) *archived {
	row, text := w.summary()
	return &archived{sum: sum, row: row, text: text}
}

// archive writes a closed swarm if its file is not up to date. s.mu is held.
func (s *Service) archive(w *Swarm) error {
	b, err := json.Marshal(w)
	if err != nil {
		return err
	}
	id, sum := w.id(), sha256.Sum256(b)
	if a := s.past[id]; a != nil && a.sum == sum {
		return nil
	}
	path := s.archivePath(id)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".tmp-*") // 0600
	if err != nil {
		return err
	}
	_, err = f.Write(b)
	err = cmp.Or(err, f.Sync(), f.Close())
	if err == nil {
		err = os.Rename(f.Name(), path)
	}
	if err != nil {
		os.Remove(f.Name())
		return err
	}
	s.past[id] = newArchived(w, sum)
	return nil
}

// forget archives the closed swarms, and takes the old ones off the board: only
// those that are safe in the archive. s.mu is held.
func (s *Service) forget(now time.Time) {
	failed := ""
	s.st.Swarms = slices.DeleteFunc(s.st.Swarms, func(w *Swarm) bool {
		if w.Closed.IsZero() {
			return false
		}
		if s.Path != "" {
			if err := s.archive(w); err != nil {
				failed = fmt.Sprintf("%s: %v", w.Name, err)
				return false
			}
		}
		return now.Sub(w.Closed) > keep
	})
	if failed != "" && failed != s.unarchived {
		log.Printf("office: swarm not archived, the board keeps it: %s", failed)
	}
	s.unarchived = failed
}

// --- what the pages read

func (s *Service) registerArchive(mux *http.ServeMux, guard func(http.HandlerFunc) http.HandlerFunc, reply func(http.ResponseWriter, any)) {
	mux.HandleFunc("GET /office/historique", guard(func(w http.ResponseWriter, r *http.Request) {
		reply(w, s.pastSwarms(r.FormValue("q")))
	}))
	mux.HandleFunc("GET /office/historique/{ref}", guard(func(w http.ResponseWriter, r *http.Request) {
		v, err := s.recap(r.PathValue("ref"))
		switch {
		case errors.Is(err, errNoSwarm):
			http.Error(w, err.Error(), http.StatusNotFound)
		case err != nil:
			log.Printf("office: recap: %v", err)
			http.Error(w, "the archive of this swarm cannot be read", http.StatusInternalServerError)
		default:
			reply(w, v)
		}
	}))
}

var errNoSwarm = errors.New("no swarm of this name in the history")

// pastSwarms lists the swarms that hold every word of q, the latest first.
func (s *Service) pastSwarms(q string) []Summary {
	s.mu.Lock()
	defer s.mu.Unlock()
	words, out, seen := strings.Fields(fold(q)), []Summary{}, map[string]bool{}
	add := func(row Summary, text string) {
		seen[row.ID] = true
		for _, x := range words {
			if !strings.Contains(text, x) {
				return
			}
		}
		out = append(out, row)
	}
	for _, w := range s.st.Swarms {
		add(w.summary())
	}
	for id, a := range s.past {
		if !seen[id] {
			add(a.row, a.text)
		}
	}
	slices.SortFunc(out, func(x, y Summary) int { return cmp.Or(y.Created.Compare(x.Created), strings.Compare(x.ID, y.ID)) })
	return out
}

// Recap is a swarm with its problems.
type Recap struct {
	ID       string          `json:"id"`
	State    string          `json:"state"`
	Goal     string          `json:"goal"`
	Map      bool            `json:"map"` // #village:NAME still shows this one
	Swarm    json.RawMessage `json:"swarm"`
	Problems []Problem       `json:"problems"`
}

// recap finds a swarm by its id, or by its name: the one that is running, else
// the latest.
func (s *Service) recap(ref string) (*Recap, error) {
	s.mu.Lock()
	id, best := "", Summary{}
	better := func(row Summary) {
		if row.ID == ref {
			id = ref
		}
		if !strings.EqualFold(row.Name, ref) {
			return
		}
		if live := row.Closed.IsZero(); best.ID == "" || live && !best.Closed.IsZero() || live == best.Closed.IsZero() && row.Created.After(best.Created) {
			best = row
		}
	}
	for _, w := range s.st.Swarms {
		row, _ := w.summary()
		better(row)
	}
	for _, a := range s.past {
		better(a.row)
	}
	if id = cmp.Or(id, best.ID); id == "" {
		s.mu.Unlock()
		return nil, errNoSwarm
	}
	shown := map[string]bool{} // the map takes the first of each name
	for _, w := range s.st.Swarms {
		first := w.Auto != nil && !shown[w.Name]
		if w.Auto != nil {
			shown[w.Name] = true
		}
		if w.id() == id {
			defer s.mu.Unlock()
			return w.recap(first)
		}
	}
	s.mu.Unlock()
	b, err := os.ReadFile(s.archivePath(id)) // id comes from the index, not from the request
	if err != nil {
		return nil, err
	}
	w := &Swarm{}
	if err := json.Unmarshal(b, w); err != nil {
		return nil, err
	}
	return w.recap(false)
}

func (w *Swarm) recap(mapped bool) (*Recap, error) {
	b, err := json.Marshal(w)
	return &Recap{ID: w.id(), State: w.fate(), Goal: firstSentence(w.Goal), Map: mapped, Swarm: b, Problems: w.problems()}, err
}

func (w *Swarm) summary() (Summary, string) {
	row := Summary{ID: w.id(), Name: w.Name, State: w.fate(), Goal: firstSentence(w.Goal), Created: w.Created, Closed: w.Closed}
	text := []string{w.Name, w.Goal}
	for _, p := range w.problems() {
		text = append(text, p.Text, p.Solution)
		switch {
		case p.Kind == "harness": // of the office, not of the work
		case p.Status == solved:
			row.Solved++
		case p.Status == partly:
			row.Partly++
		default:
			row.Open++
		}
	}
	return row, fold(strings.Join(text, "\n"))
}

// fate: running, ended (by a vote), stopped (by the user) or closed (by its lead).
func (w *Swarm) fate() string {
	switch {
	case w.Closed.IsZero():
		return "running"
	case !w.stopped():
		return "ended"
	case w.Auto == nil:
		return "closed"
	}
	return "stopped"
}

// firstSentence of a goal. One that says too little ("Hello!") brings the next.
func firstSentence(t string) string {
	t = strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(t), "#"))
	for i, r := range t {
		end := r == '\n' || strings.ContainsRune(".!?", r) && i+1 < len(t) && strings.ContainsRune(" \n", rune(t[i+1]))
		if end && i >= 12 {
			t = t[:i+1]
			break
		}
	}
	return short(t, 200)
}

var accents = strings.NewReplacer("à", "a", "â", "a", "ä", "a", "ç", "c", "é", "e", "è", "e", "ê", "e", "ë", "e", "î", "i", "ï", "i", "ô", "o", "ö", "o", "ù", "u", "û", "u", "ü", "u", "œ", "oe", "’", "'")

// fold: a search ignores case and accents.
func fold(t string) string { return accents.Replace(strings.ToLower(t)) }
