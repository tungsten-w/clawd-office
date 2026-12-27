// Package agentd serves the local Claude Code state over HTTP, on the
// NetBird interface only.
//
//	GET /state   one JSON snapshot
//	GET /events  Server-Sent Events, one "snapshot" event per change
package agentd

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
)

// DefaultPort is the single port clawd-office uses.
const DefaultPort = 7878

// Scanner returns the current snapshot; claudestate.Scan in production.
type Scanner func(now time.Time) (claudestate.Snapshot, error)

// Server polls the scanner and fans out changes to SSE clients.
type Server struct {
	scan     Scanner
	interval time.Duration

	// OnChange, if set, is called (outside locks) with every snapshot that
	// differs from the previous one, including the first.
	OnChange func(claudestate.Snapshot)

	mu      sync.Mutex
	current []byte // JSON of the latest snapshot
	subs    map[chan []byte]struct{}
}

func New(scan Scanner, interval time.Duration) *Server {
	if interval <= 0 {
		interval = time.Second
	}
	return &Server{scan: scan, interval: interval, subs: map[chan []byte]struct{}{}}
}

// Run polls until ctx is done.
func (s *Server) Run(ctx context.Context) {
	s.Refresh()
	t := time.NewTicker(s.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.Refresh()
		}
	}
}

// Refresh rescans; subscribers are only notified when something other than
// the snapshot timestamp changed.
func (s *Server) Refresh() {
	snap, err := s.scan(time.Now())
	if err != nil {
		return
	}
	body, _ := json.Marshal(snap)
	cmp := snap
	cmp.Time = time.Time{}
	key, _ := json.Marshal(cmp)

	s.mu.Lock()
	changed := s.swap(body, key)
	s.mu.Unlock()
	if changed && s.OnChange != nil {
		s.OnChange(snap)
	}
}

// swap stores body and notifies subscribers if key changed. s.mu is held.
func (s *Server) swap(body, key []byte) bool {
	var prevKey []byte
	if s.current != nil {
		var prev claudestate.Snapshot
		_ = json.Unmarshal(s.current, &prev)
		prev.Time = time.Time{}
		prevKey, _ = json.Marshal(prev)
	}
	s.current = body
	if bytes.Equal(prevKey, key) {
		return false
	}
	for ch := range s.subs {
		select {
		case ch <- body:
		default: // slow client: it will get the next one
		}
	}
	return true
}

func (s *Server) snapshot() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.current
}

// Register adds the daemon routes (/state, /events) to mux.
func (s *Server) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /state", s.handleState)
	mux.HandleFunc("GET /events", s.handleEvents)
}

// Handler returns the daemon routes, refusing the source IPs in deny.
func (s *Server) Handler(deny ...net.IP) http.Handler {
	mux := http.NewServeMux()
	s.Register(mux)
	return Deny(mux, deny...)
}

// Deny wraps h so that requests whose source IP is in deny get 403 (e.g.
// mesh peers that must not see agent activity).
func Deny(h http.Handler, deny ...net.IP) http.Handler {
	if len(deny) == 0 {
		return h
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		ip := net.ParseIP(host)
		if err != nil || ip == nil {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		for _, d := range deny {
			if d.Equal(ip) {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
		}
		h.ServeHTTP(w, r)
	})
}

// ParseIPs parses a list of IP addresses (for --deny-ip).
func ParseIPs(list []string) ([]net.IP, error) {
	var out []net.IP
	for _, v := range list {
		for _, f := range strings.Split(v, ",") {
			f = strings.TrimSpace(f)
			if f == "" {
				continue
			}
			ip := net.ParseIP(f)
			if ip == nil {
				return nil, fmt.Errorf("invalid IP %q", f)
			}
			out = append(out, ip)
		}
	}
	return out, nil
}

func (s *Server) handleState(w http.ResponseWriter, r *http.Request) {
	body := s.snapshot()
	if body == nil {
		http.Error(w, "not ready", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(body)
	w.Write([]byte("\n"))
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")

	ch := make(chan []byte, 4)
	s.mu.Lock()
	s.subs[ch] = struct{}{}
	first := s.current
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.subs, ch)
		s.mu.Unlock()
	}()

	send := func(b []byte) error {
		_, err := fmt.Fprintf(w, "event: snapshot\ndata: %s\n\n", b)
		fl.Flush()
		return err
	}
	if first != nil && send(first) != nil {
		return
	}
	ping := time.NewTicker(15 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case b := <-ch:
			if send(b) != nil {
				return
			}
		case <-ping.C:
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			fl.Flush()
		}
	}
}

// ListenAddr picks the address to bind. An explicit address must not be a
// wildcard; otherwise the IPv4 address of the NetBird interface is used.
func ListenAddr(explicit, iface string, port int) (string, error) {
	if explicit != "" {
		host, _, err := net.SplitHostPort(explicit)
		if err != nil {
			return "", fmt.Errorf("--listen %q: %w", explicit, err)
		}
		ip := net.ParseIP(host)
		if ip == nil || ip.IsUnspecified() {
			return "", fmt.Errorf("--listen %q: refusing a wildcard or hostname, give the NetBird IP", explicit)
		}
		return explicit, nil
	}
	ip, err := InterfaceIPv4(iface)
	if err != nil {
		return "", err
	}
	return net.JoinHostPort(ip.String(), fmt.Sprint(port)), nil
}

// InterfaceIPv4 returns the first IPv4 address of the named interface.
func InterfaceIPv4(name string) (net.IP, error) {
	n, err := InterfaceNet(name)
	if err != nil {
		return nil, err
	}
	return n.IP, nil
}

// InterfaceNet returns that address with the mask of its network.
func InterfaceNet(name string) (*net.IPNet, error) {
	ifc, err := net.InterfaceByName(name)
	if err != nil {
		return nil, fmt.Errorf("interface %s: %w (is NetBird up?)", name, err)
	}
	addrs, err := ifc.Addrs()
	if err != nil {
		return nil, err
	}
	for _, a := range addrs {
		if n, ok := a.(*net.IPNet); ok && n.IP.To4() != nil {
			return &net.IPNet{IP: n.IP.To4(), Mask: n.Mask}, nil
		}
	}
	return nil, errors.New("interface " + name + " has no IPv4 address")
}

// Serve runs the HTTP server on addr until ctx is done.
func Serve(ctx context.Context, addr string, h http.Handler) error {
	return ServeTLS(ctx, addr, h, nil)
}

// ServeTLS is Serve over https when conf is not nil.
func ServeTLS(ctx context.Context, addr string, h http.Handler, conf *tls.Config) error {
	srv := &http.Server{
		Addr:              addr,
		Handler:           h,
		ReadHeaderTimeout: 5 * time.Second,
		MaxHeaderBytes:    16 << 10,
		TLSConfig:         conf,
	}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		srv.Shutdown(sctx)
	}()
	var err error
	if conf != nil {
		err = srv.ListenAndServeTLS("", "")
	} else {
		err = srv.ListenAndServe()
	}
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}
