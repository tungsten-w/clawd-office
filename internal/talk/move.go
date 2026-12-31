package talk

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

// A session goes on on another machine, with its conversation. The web server
// asks both daemons, one after the other (internal/office/move.go):
//
//	GET  /talk/move               {"version","agents"}: what may come here
//	GET  /talk/move/{sid}/info    Baggage; its sum only once the session is over
//	GET  /talk/move/{sid}/file    the conversation, once the session is over
//	POST /talk/move/{sid}/file    ?agent=&name=, and its sum: kept aside, checked
//	POST /talk/move/{sid}/open    {"dir","from"}: put in its place and resumed
//	POST /talk/move/{sid}/gone    {"to"}: it lives there now, not here any more
//
// Only the conversation travels: no login, no setting, no file of the project.
// Its place is worked out here, never taken from the other machine, and a
// conversation that is already here is only replaced by a longer version of
// itself. The daemon cannot write in ~/.claude nor ~/.codex: the script of the
// new terminal does it. Trusting the folder is left to the user.

const (
	moveVersion = 1
	SumHeader   = "X-Clawd-Sha256"
	stagedFor   = time.Hour
)

var moveMax int64 = 512 << 20 // bytes of a conversation

// Baggage is what a session takes with it.
type Baggage struct {
	Agent string `json:"agent"`
	Cwd   string `json:"cwd"`
	Title string `json:"title,omitempty"`
	Name  string `json:"name"` // of its file
	Size  int64  `json:"size"`
	Sum   string `json:"sum,omitempty"`
}

func (s *Service) registerMove(mux *http.ServeMux) {
	mux.Handle("GET /talk/move", s.guard(func(w http.ResponseWriter, r *http.Request) {
		l := []string{}
		for _, a := range []string{"claude", "codex"} {
			if s.program(r.Context(), a) != "" {
				l = append(l, a)
			}
		}
		writeJSON(w, map[string]any{"version": moveVersion, "agents": l})
	}))
	mux.Handle("GET /talk/move/{sid}/info", s.guard(s.moveInfo))
	mux.Handle("GET /talk/move/{sid}/file", s.guard(s.moveOut))
	mux.Handle("POST /talk/move/{sid}/file", s.guard(s.moveIn))
	mux.Handle("POST /talk/move/{sid}/open", s.guard(s.moveOpen))
	mux.Handle("POST /talk/move/{sid}/gone", s.guard(s.moveGone))
}

// leaver finds the conversation of a session that may move.
func (s *Service) leaver(w http.ResponseWriter, r *http.Request) (p claudestate.Past, live, ok bool) {
	sid := r.PathValue("sid")
	if !sidRe.MatchString(sid) {
		http.Error(w, "bad session id", http.StatusBadRequest)
		return
	}
	if p, ok = claudestate.FindPast(s.Opts, sid); !ok {
		http.Error(w, "this session has no conversation to take along yet", http.StatusNotFound)
		return
	}
	if p.Agent != "claude" && p.Agent != "codex" || p.File() == "" {
		http.Error(w, "only Claude Code and Codex can move", http.StatusConflict)
		return p, false, false
	}
	_, live = claudestate.FindSession(s.Opts, sid)
	return p, live || p.Held, true
}

func (s *Service) moveInfo(w http.ResponseWriter, r *http.Request) {
	p, live, ok := s.leaver(w, r)
	if !ok {
		return
	}
	f, err := os.Open(p.File())
	if err != nil {
		http.Error(w, "its conversation cannot be read", http.StatusInternalServerError)
		return
	}
	defer f.Close()
	b := Baggage{Agent: p.Agent, Cwd: s.cwdOf(p), Title: p.Title, Name: filepath.Base(p.File())}
	if st, err := f.Stat(); err == nil {
		b.Size = st.Size()
	}
	if b.Size > moveMax {
		http.Error(w, fmt.Sprintf("its conversation is too big to move (%d MB)", b.Size>>20), http.StatusConflict)
		return
	}
	if !live {
		h := sha256.New()
		if b.Size, err = io.Copy(h, f); err != nil {
			http.Error(w, "its conversation cannot be read", http.StatusInternalServerError)
			return
		}
		b.Sum = hex.EncodeToString(h.Sum(nil))
	}
	writeJSON(w, b)
}

func (s *Service) moveOut(w http.ResponseWriter, r *http.Request) {
	p, live, ok := s.leaver(w, r)
	if !ok {
		return
	}
	if live {
		http.Error(w, "this session is still open", http.StatusConflict)
		return
	}
	f, err := os.Open(p.File())
	if err != nil {
		http.Error(w, "its conversation cannot be read", http.StatusInternalServerError)
		return
	}
	defer f.Close()
	if st, err := f.Stat(); err == nil {
		w.Header().Set("Content-Length", fmt.Sprint(st.Size()))
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	io.Copy(w, f)
}

func (s *Service) stageDir() string { return filepath.Join(filepath.Dir(s.TokenPath), "moves") }
func (s *Service) staged(sid string) string {
	return filepath.Join(s.stageDir(), sid+".jsonl")
}

// sweepStaged forgets the conversations that never found their place.
func (s *Service) sweepStaged() {
	l, _ := os.ReadDir(s.stageDir())
	for _, e := range l {
		if i, err := e.Info(); err == nil && i.Mode().IsRegular() && time.Since(i.ModTime()) > stagedFor {
			os.Remove(filepath.Join(s.stageDir(), e.Name()))
		}
	}
}

// arrival is written next to the conversation until it opens.
type arrival struct {
	Agent string `json:"agent"`
	Name  string `json:"name"`
}

func (s *Service) moveIn(w http.ResponseWriter, r *http.Request) {
	sid, a := r.PathValue("sid"), arrival{r.URL.Query().Get("agent"), r.URL.Query().Get("name")}
	sum := r.Header.Get(SumHeader)
	// The place depends on the folder, any will do to check the names.
	if _, ok := claudestate.PlaceOf(s.Opts, a.Agent, sid, a.Name, "/"); !ok || !sidRe.MatchString(sid) || len(sum) != 64 {
		http.Error(w, "this is not the conversation of a session", http.StatusBadRequest)
		return
	}
	if _, live := claudestate.FindSession(s.Opts, sid); live {
		http.Error(w, "this session is already open here", http.StatusConflict)
		return
	}
	if r.ContentLength > moveMax {
		http.Error(w, "this conversation is too big", http.StatusRequestEntityTooLarge)
		return
	}
	s.sweepStaged()
	fail := func(err error) {
		code := http.StatusBadRequest
		if errors.As(err, new(*os.PathError)) {
			code = http.StatusInsufficientStorage
		}
		http.Error(w, "the conversation did not arrive: "+err.Error(), code)
	}
	if err := os.MkdirAll(s.stageDir(), 0o700); err != nil {
		fail(err)
		return
	}
	tmp, err := os.CreateTemp(s.stageDir(), "in-*") // 0600
	if err != nil {
		fail(err)
		return
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	h := sha256.New()
	if _, err := io.Copy(io.MultiWriter(tmp, h), http.MaxBytesReader(w, r.Body, moveMax)); err != nil {
		fail(err)
		return
	}
	if hex.EncodeToString(h.Sum(nil)) != sum {
		fail(errors.New("it was damaged on the way"))
		return
	}
	if err := ofSession(tmp, a.Agent, sid); err != nil {
		fail(err)
		return
	}
	b, _ := json.Marshal(a)
	if err := errors.Join(tmp.Sync(), os.WriteFile(s.staged(sid)+".json", b, 0o600), os.Rename(tmp.Name(), s.staged(sid))); err != nil {
		fail(err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ofSession: whole lines of JSON, that say they are of this session.
func ofSession(f io.ReadSeeker, agent, sid string) error {
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return err
	}
	rd, mine := bufio.NewReaderSize(f, 1<<20), false
	for n := 0; ; n++ {
		line, err := rd.ReadBytes('\n')
		if len(bytes.TrimSpace(line)) > 0 {
			if !json.Valid(line) {
				return errors.New("it is not a conversation")
			}
			if !mine && (n == 0 || agent == "claude") {
				var x struct {
					SessionID string `json:"sessionId"`
					Type      string
					Payload   struct{ ID string }
				}
				json.Unmarshal(line, &x)
				mine = agent == "claude" && x.SessionID == sid || agent == "codex" && x.Type == "session_meta" && "codex-"+x.Payload.ID == sid
			}
		}
		if err == io.EOF {
			break
		} else if err != nil {
			return err
		}
	}
	if !mine {
		return errors.New("it is the conversation of another session")
	}
	return nil
}

// begins: the file old is the beginning of the file now, or all of it.
func begins(old, now string) bool {
	a, err := os.Open(old)
	if err != nil {
		return false
	}
	defer a.Close()
	b, err := os.Open(now)
	if err != nil {
		return false
	}
	defer b.Close()
	x, y := make([]byte, 256<<10), make([]byte, 256<<10)
	for {
		n, err := io.ReadFull(a, x)
		if m, _ := io.ReadFull(b, y[:n]); m != n || !bytes.Equal(x[:n], y[:n]) {
			return false
		}
		if err != nil {
			return err == io.EOF || err == io.ErrUnexpectedEOF
		}
	}
}

func (s *Service) moveOpen(w http.ResponseWriter, r *http.Request) {
	var q struct{ Dir, From, To string }
	sid := r.PathValue("sid")
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&q) != nil || !sidRe.MatchString(sid) {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	dir := fullPath(q.Dir)
	if st, err := os.Stat(dir); dir == "" || err != nil || !st.IsDir() {
		http.Error(w, "this folder does not exist on this machine", http.StatusBadRequest)
		return
	}
	dir, err := filepath.EvalSymlinks(dir) // as the programs see it
	if err != nil {
		http.Error(w, "this folder cannot be read", http.StatusBadRequest)
		return
	}
	var a arrival
	b, err := os.ReadFile(s.staged(sid) + ".json")
	if err != nil || json.Unmarshal(b, &a) != nil {
		http.Error(w, "its conversation has not arrived", http.StatusConflict)
		return
	}
	place, ok := claudestate.PlaceOf(s.Opts, a.Agent, sid, a.Name, dir)
	bin := s.program(r.Context(), a.Agent)
	switch {
	case !ok:
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	case bin == "":
		http.Error(w, a.Agent+" is not installed on this machine", http.StatusConflict)
		return
	}
	s.former.starting.Lock() // the same conversation must never run twice
	defer s.former.starting.Unlock()
	if _, live := claudestate.FindSession(s.Opts, sid); live {
		http.Error(w, "this session is already open here", http.StatusConflict)
		return
	}
	src := s.staged(sid)
	before := [][]string{{"mkdir", "-p", "-m", "700", "--", filepath.Dir(place)}}
	for _, old := range claudestate.FilesOf(s.Opts, sid) { // it has been here before
		if !begins(old, src) {
			http.Error(w, "this machine has another version of this conversation, which went on by itself: nothing was replaced", http.StatusConflict)
			return
		}
		before = append(before, []string{"mv", "-f", "--", old, old + ".before-move"})
	}
	// ln would fail on another disk; -n and the check never replace a file.
	before = append(before, []string{"cp", "-n", "--", src, place}, []string{"cmp", "-s", "--", src, place}, []string{"chmod", "600", "--", place})
	_, hex := newID(a.Agent)
	name := a.Agent + "-" + hex
	_, cmd := resume(claudestate.Past{SessionID: sid, Agent: a.Agent, Cwd: dir, Moved: true}, bin, movedNote(q.From, q.To, dir), false)
	if s.former.coming == nil {
		s.former.coming = map[string]string{}
	}
	s.former.coming[sid] = name
	// Known before it opens: its first lines still name the folder it left.
	s.noteLeaving(sid, func(l *leaving) { *l = leaving{Cwd: dir, Back: time.Now()} })
	if err := s.open(context.WithoutCancel(r.Context()), name, dir, startScript(before, cmd, dir, false)); err != nil {
		http.Error(w, "tmux: "+err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]string{"session_id": sid, "tmux": name})
}

// movedNote tells the agent where it is: it would act on what it remembers of
// the other machine.
func movedNote(from, to, dir string) string {
	clean := func(t string) string { return clipLine(cleanText(t), 80) }
	return fmt.Sprintf("The user moved this session from the machine “%s” to the machine “%s”. You are now on “%s”, in %s. The files, programs, paths and running processes you remember are those of “%s”: none of them came along, so check before you rely on them. Do nothing now: wait for the user's next request.",
		clean(from), clean(to), clean(to), dir, clean(from))
}

func clipLine(t string, n int) string {
	t = strings.Join(strings.Fields(t), " ")
	if r := []rune(t); len(r) > n {
		t = string(r[:n])
	}
	return t
}

func (s *Service) moveGone(w http.ResponseWriter, r *http.Request) {
	var q struct{ To string }
	sid := r.PathValue("sid")
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&q) != nil || !sidRe.MatchString(sid) || q.To == "" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	s.noteLeaving(sid, func(l *leaving) { l.MovedTo = clipLine(cleanText(q.To), 80) })
	w.WriteHeader(http.StatusNoContent)
}

// cwdOf is the folder where a session works: one that moved here still has,
// in its first lines, the one it left.
func (s *Service) cwdOf(p claudestate.Past) string {
	s.former.mu.Lock()
	defer s.former.mu.Unlock()
	if all, err := s.leavings(); err == nil && all[p.SessionID].Cwd != "" {
		return all[p.SessionID].Cwd
	}
	return p.Cwd
}
