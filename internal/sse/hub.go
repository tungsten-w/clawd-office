// Package sse is a tiny Server-Sent Events fan-out hub.
package sse

import (
	"fmt"
	"net/http"
	"sync"
	"time"
)

// Hub keeps the latest payload and pushes every new one to subscribers.
type Hub struct {
	Event string // SSE event name

	mu      sync.Mutex
	current []byte
	subs    map[chan []byte]struct{}
}

func NewHub(event string) *Hub { return &Hub{Event: event, subs: map[chan []byte]struct{}{}} }

// Publish stores body and sends it to every subscriber (slow ones skip it).
func (h *Hub) Publish(body []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.current = body
	for ch := range h.subs {
		select {
		case ch <- body:
		default:
		}
	}
}

// Current returns the latest payload (nil before the first Publish).
func (h *Hub) Current() []byte {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.current
}

// ServeJSON writes the latest payload as a JSON document.
func (h *Hub) ServeJSON(w http.ResponseWriter, r *http.Request) {
	b := h.Current()
	if b == nil {
		http.Error(w, "not ready", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(b)
}

// ServeHTTP streams payloads as SSE until the client goes away.
func (h *Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")

	ch := make(chan []byte, 4)
	h.mu.Lock()
	h.subs[ch] = struct{}{}
	first := h.current
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.subs, ch)
		h.mu.Unlock()
	}()
	send := func(b []byte) error {
		_, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", h.Event, b)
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
