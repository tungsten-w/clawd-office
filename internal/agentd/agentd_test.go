package agentd

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

func fakeScanner(state *atomic.Value) Scanner {
	return func(now time.Time) (claudestate.Snapshot, error) {
		return claudestate.Snapshot{Host: "h", Time: now, Agents: []claudestate.Agent{{Name: "a", State: state.Load().(claudestate.State)}}}, nil
	}
}

func TestStateAndEvents(t *testing.T) {
	var st atomic.Value
	st.Store(claudestate.Idle)
	s := New(fakeScanner(&st), 10*time.Millisecond)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go s.Run(ctx)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()

	time.Sleep(30 * time.Millisecond)
	res, err := http.Get(ts.URL + "/state")
	if err != nil {
		t.Fatal(err)
	}
	var snap claudestate.Snapshot
	json.NewDecoder(res.Body).Decode(&snap)
	res.Body.Close()
	if len(snap.Agents) != 1 || snap.Agents[0].State != claudestate.Idle {
		t.Fatalf("state: %+v", snap)
	}

	res, err = http.Get(ts.URL + "/events")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	sc := bufio.NewScanner(res.Body)
	var states []string
	deadline := time.After(2 * time.Second)
	changed := false
	for len(states) < 2 {
		lines := make(chan string)
		go func() {
			if sc.Scan() {
				lines <- sc.Text()
			}
		}()
		select {
		case <-deadline:
			t.Fatalf("timeout, got %v", states)
		case l := <-lines:
			if strings.HasPrefix(l, "data: ") {
				var s claudestate.Snapshot
				json.Unmarshal([]byte(l[6:]), &s)
				states = append(states, string(s.Agents[0].State))
				if !changed {
					changed = true
					st.Store(claudestate.Working)
				}
			}
		}
	}
	if states[0] != "idle" || states[1] != "working" {
		t.Fatalf("events %v", states)
	}
}

func TestListenAddrRefusesWildcards(t *testing.T) {
	for _, bad := range []string{"0.0.0.0:7878", "[::]:7878", ":7878", "localhost:7878"} {
		if _, err := ListenAddr(bad, "wt0", 7878); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
	if a, err := ListenAddr("127.0.0.1:9", "", 0); err != nil || a != "127.0.0.1:9" {
		t.Errorf("explicit loopback: %v %v", a, err)
	}
	if _, err := ListenAddr("", "does-not-exist0", 7878); err == nil {
		t.Error("missing interface accepted")
	}
}

func TestDenyIP(t *testing.T) {
	var st atomic.Value
	st.Store(claudestate.Idle)
	s := New(fakeScanner(&st), time.Second)
	s.Refresh()
	deny, err := ParseIPs([]string{"100.64.0.9, 127.0.0.1"})
	if err != nil || len(deny) != 2 {
		t.Fatal(err)
	}
	h := s.Handler(deny...)
	for ip, want := range map[string]int{"127.0.0.1:5555": 403, "100.64.0.9:1": 403, "100.64.0.3:1": 200} {
		req := httptest.NewRequest("GET", "/state", nil)
		req.RemoteAddr = ip
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Errorf("%s: got %d want %d", ip, rec.Code, want)
		}
	}
	if _, err := ParseIPs([]string{"nope"}); err == nil {
		t.Error("bad IP accepted")
	}
}
