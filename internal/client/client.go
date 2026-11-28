// Package client talks to clawd-office agent daemons.
package client

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

var transport = &http.Transport{
	DialContext:           (&net.Dialer{Timeout: 3 * time.Second}).DialContext,
	ResponseHeaderTimeout: 5 * time.Second,
	MaxIdleConnsPerHost:   1,
}

// Fetch gets one snapshot from GET /state.
func Fetch(ctx context.Context, addr string) (claudestate.Snapshot, error) {
	var s claudestate.Snapshot
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+"/state", nil)
	if err != nil {
		return s, err
	}
	res, err := (&http.Client{Transport: transport, Timeout: 5 * time.Second}).Do(req)
	if err != nil {
		return s, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return s, fmt.Errorf("%s: %s", addr, res.Status)
	}
	err = json.NewDecoder(res.Body).Decode(&s)
	return s, err
}

// Update is one event from Stream: a snapshot, or an error (Err != nil)
// meaning the daemon is currently unreachable.
type Update struct {
	Snapshot claudestate.Snapshot
	Err      error
}

// Stream follows GET /events and calls fn for every snapshot or error,
// reconnecting with backoff until ctx is done.
func Stream(ctx context.Context, addr string, fn func(Update)) {
	backoff := 2 * time.Second
	for ctx.Err() == nil {
		got, err := streamOnce(ctx, addr, fn)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			fn(Update{Err: err})
		}
		if got {
			backoff = 2 * time.Second
		} else if backoff < 30*time.Second {
			backoff *= 2
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
	}
}

func streamOnce(ctx context.Context, addr string, fn func(Update)) (got bool, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+"/events", nil)
	if err != nil {
		return false, err
	}
	res, err := (&http.Client{Transport: transport}).Do(req)
	if err != nil {
		return false, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return false, fmt.Errorf("%s", res.Status)
	}
	// Detect a silently dead link: the daemon pings every 15s.
	sctx, cancel := context.WithCancel(ctx)
	defer cancel()
	lines := make(chan string)
	errc := make(chan error, 1)
	go func() {
		sc := bufio.NewScanner(res.Body)
		sc.Buffer(make([]byte, 0, 64<<10), 8<<20)
		for sc.Scan() {
			select {
			case lines <- sc.Text():
			case <-sctx.Done():
				return
			}
		}
		if sc.Err() != nil {
			errc <- sc.Err()
		} else {
			errc <- fmt.Errorf("stream closed")
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return got, nil
		case err := <-errc:
			return got, err
		case <-time.After(40 * time.Second):
			return got, fmt.Errorf("no data for 40s")
		case l := <-lines:
			data, ok := strings.CutPrefix(l, "data: ")
			if !ok {
				continue
			}
			var s claudestate.Snapshot
			if json.Unmarshal([]byte(data), &s) == nil {
				got = true
				fn(Update{Snapshot: s})
			}
		}
	}
}
