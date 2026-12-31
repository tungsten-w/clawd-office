package web

import (
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/tungsten-w/clawd-office/internal/mesh"
	"github.com/tungsten-w/clawd-office/internal/talk"
)

var machineRe = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

var talkClient = &http.Client{Timeout: 8 * time.Second}

// Codex may take minutes to close a conversation and its subagents.
var closeClient = &http.Client{Timeout: 5 * time.Minute}

var uploadClient = &http.Client{Timeout: 2 * time.Minute}

// The live terminal lasts as long as it is watched.
var streamClient = &http.Client{Transport: &http.Transport{
	DialContext:           (&net.Dialer{Timeout: 5 * time.Second, KeepAlive: 15 * time.Second}).DialContext,
	ResponseHeaderTimeout: 8 * time.Second,
}}

func relay(w http.ResponseWriter, body io.Reader) {
	rc, buf := http.NewResponseController(w), make([]byte, 64<<10)
	for {
		n, err := body.Read(buf)
		if n > 0 {
			if _, werr := w.Write(buf[:n]); werr != nil {
				return
			}
			rc.Flush()
		}
		if err != nil {
			return
		}
	}
}

// talkProxy relays /mesh/talk/{machine}/... to the /talk/... routes of that
// machine's daemon (this one for the local machine). The token is checked
// here (or the device trusted, see talk.Gate), then the daemon that answers
// gets the token of this server.
func talkProxy(agg *mesh.Aggregator, local http.Handler, gate talk.Gate) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		authorized, on := gate.Authorized(r)
		if !on {
			http.Error(w, "talk disabled (no talk.token on the web server)", http.StatusNotFound)
			return
		}
		if !authorized {
			http.Error(w, "bad token", http.StatusUnauthorized)
			return
		}
		name, rest := r.PathValue("machine"), r.PathValue("rest")
		if !machineRe.MatchString(name) {
			http.Error(w, "bad machine", http.StatusBadRequest)
			return
		}
		addr, self, ok := agg.Locate(name)
		if !ok {
			http.Error(w, "unknown machine", http.StatusNotFound)
			return
		}
		path := "/talk/" + rest
		if self {
			r2 := r.Clone(r.Context())
			r2.URL.Path, r2.URL.RawPath = path, ""
			r2.Header.Set(talk.Header, talk.ReadToken(gate.TokenPath))
			local.ServeHTTP(w, r2)
			return
		}
		client, limit := talkClient, int64(256<<10)
		switch {
		case strings.HasSuffix(rest, "/term"):
			client = streamClient
		case strings.HasSuffix(rest, "/fire"):
			client = closeClient
		case strings.HasSuffix(rest, "/upload"):
			client, limit = uploadClient, 21<<20
		}
		req, err := http.NewRequestWithContext(r.Context(), r.Method, "http://"+addr+path, http.MaxBytesReader(w, r.Body, limit))
		if err != nil {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		req.URL.RawQuery = r.URL.RawQuery
		req.Header.Set(talk.Header, talk.ReadToken(gate.TokenPath))
		req.Header.Set("Content-Type", r.Header.Get("Content-Type"))
		res, err := client.Do(req)
		if err != nil {
			http.Error(w, "daemon "+name+" unreachable", http.StatusBadGateway)
			return
		}
		defer res.Body.Close()
		if ct := res.Header.Get("Content-Type"); ct != "" {
			w.Header().Set("Content-Type", ct)
		}
		w.WriteHeader(res.StatusCode)
		if client == streamClient {
			relay(w, res.Body)
			return
		}
		io.Copy(w, io.LimitReader(res.Body, 4<<20))
	}
}
