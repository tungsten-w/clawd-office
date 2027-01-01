// Package codexrpc sends a prompt to a running Codex conversation through
// the app-server its terminal is attached to: JSON-RPC in WebSocket text
// frames, on a unix socket only this user can open. The conversation is
// designated by its thread id and its settings (model, sandbox, approvals)
// are left untouched.
package codexrpc

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// ErrUnsure: the connection broke after the request left, so the message
// may or may not have been delivered. Any other error means it was not.
var ErrUnsure = errors.New("no answer, the message may have been delivered")

const maxFrame = 16 << 20

// SocketIn is the control socket of the managed app-server in a Codex home.
func SocketIn(codexDir string) string {
	return filepath.Join(codexDir, "app-server-control", "app-server-control.sock")
}

// Client opens one short connection per operation.
type Client struct {
	Socket string

	mu     sync.Mutex
	loaded []string
	at     time.Time
}

// Loaded reports whether the app-server has this thread open. The answer is
// kept for a few seconds: the conversation is polled.
func (c *Client) Loaded(ctx context.Context, thread string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if time.Since(c.at) > 5*time.Second {
		c.loaded, c.at = nil, time.Now()
		_ = c.with(ctx, func(s *session) error {
			var err error
			c.loaded, err = s.loaded()
			return err
		})
	}
	return slices.Contains(c.loaded, thread)
}

// Send gives text and files to the thread: a new turn, or more input for the turn in
// progress.
func (c *Client) Send(ctx context.Context, thread, text string, files ...string) error {
	input := []any{}
	if text != "" {
		input = append(input, map[string]any{"type": "text", "text": text, "text_elements": []any{}})
	}
	for _, p := range files { // of this machine: images and recordings
		kind := "localImage"
		switch strings.ToLower(filepath.Ext(p)) {
		case ".webm", ".m4a", ".ogg", ".mp3", ".wav":
			kind = "localAudio"
		}
		input = append(input, map[string]any{"type": kind, "path": p})
	}
	return c.with(ctx, func(s *session) error {
		ids, err := s.loaded()
		if err != nil {
			return errors.New("app-server: " + err.Error())
		}
		// Never wake up a closed conversation.
		if !slices.Contains(ids, thread) {
			return errNotOpen
		}
		return s.call("turn/start", map[string]any{
			"threadId": thread,
			"input":    input,
		}, nil)
	})
}

// Interrupt stops the turn in progress, if any.
func (c *Client) Interrupt(ctx context.Context, thread string) error {
	return c.with(ctx, func(s *session) error {
		var turns struct {
			Data []struct{ ID, Status string }
		}
		if err := s.call("thread/turns/list", map[string]any{"threadId": thread, "limit": 1}, &turns); err != nil {
			return err
		}
		if len(turns.Data) == 0 || turns.Data[0].Status != "inProgress" {
			return errors.New("nothing to interrupt")
		}
		return s.call("turn/interrupt", map[string]any{"threadId": thread, "turnId": turns.Data[0].ID}, nil)
	})
}

// Close ends one conversation of the app-server and leaves the others alone.
// Unsubscribing only counts for our own connection: archiving is what unloads
// a thread others look at. It is put back at once, so that it can be resumed.
// Codex gives ten seconds and more to the thread, then to each of its subagents
// in turn: hanging up before its answer would leave the work half done.
func (c *Client) Close(ctx context.Context, thread string) error {
	ctx = context.WithoutCancel(ctx) // never leave it archived halfway
	err := c.within(ctx, archiveTime, func(s *session) error {
		ids, err := s.loaded()
		if err != nil {
			return errors.New("app-server: " + err.Error())
		}
		if !slices.Contains(ids, thread) {
			return errNotOpen
		}
		return s.call("thread/archive", map[string]any{"threadId": thread}, nil)
	})
	if err != nil && !errors.Is(err, ErrUnsure) {
		return err
	}
	var back error
	for i := range 3 {
		if i > 0 {
			time.Sleep(300 * time.Millisecond)
		}
		if back = c.within(ctx, 30*time.Second, func(s *session) error {
			return s.call("thread/unarchive", map[string]any{"threadId": thread}, nil)
		}); back == nil {
			break
		}
	}
	c.mu.Lock()
	c.at = time.Time{} // what is loaded has changed
	c.mu.Unlock()
	if err != nil {
		return err
	}
	if back != nil {
		return fmt.Errorf("it is closed, but Codex kept it in its archive (codex unarchive %s): %w", thread, back)
	}
	return nil
}

const archiveTime = 150 * time.Second

var errNotOpen = errors.New("this conversation is not open in the app-server")

func (c *Client) with(ctx context.Context, fn func(*session) error) error {
	return c.within(ctx, 6*time.Second, fn)
}

func (c *Client) within(ctx context.Context, limit time.Duration, fn func(*session) error) error {
	d := net.Dialer{Timeout: 2 * time.Second}
	conn, err := d.DialContext(ctx, "unix", c.Socket)
	if err != nil {
		return errors.New("app-server unreachable")
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(limit))
	s := &session{conn: conn, r: bufio.NewReader(conn)}
	if err := s.open(); err != nil {
		return errors.New("app-server: " + err.Error())
	}
	return fn(s)
}

type session struct {
	conn net.Conn
	r    *bufio.Reader
	id   int
}

func (s *session) open() error {
	key := make([]byte, 16)
	rand.Read(key)
	fmt.Fprintf(s.conn, "GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n",
		base64.StdEncoding.EncodeToString(key))
	res, err := http.ReadResponse(s.r, nil)
	if err != nil {
		return err
	}
	if res.StatusCode != http.StatusSwitchingProtocols {
		return errors.New(res.Status)
	}
	if err := s.call("initialize", map[string]any{
		"clientInfo":   map[string]string{"name": "clawd-office", "title": "clawd-office", "version": "1"},
		"capabilities": nil,
	}, nil); err != nil {
		return err
	}
	return s.write(1, []byte(`{"method":"initialized"}`))
}

func (s *session) loaded() ([]string, error) {
	var res struct{ Data []string }
	err := s.call("thread/loaded/list", map[string]any{}, &res)
	return res.Data, err
}

// call sends one request and waits for its answer, skipping notifications.
func (s *session) call(method string, params, out any) error {
	s.id++
	body, err := json.Marshal(map[string]any{"id": s.id, "method": method, "params": params})
	if err != nil {
		return err
	}
	if err := s.write(1, body); err != nil {
		return ErrUnsure
	}
	for {
		msg, err := s.read()
		if err != nil {
			return ErrUnsure
		}
		var r struct {
			ID     json.RawMessage
			Method string
			Result json.RawMessage
			Error  *struct{ Message string }
		}
		if json.Unmarshal(msg, &r) != nil || r.Method != "" || string(r.ID) != fmt.Sprint(s.id) {
			continue
		}
		if r.Error != nil {
			return errors.New(r.Error.Message)
		}
		if out != nil {
			return json.Unmarshal(r.Result, out)
		}
		return nil
	}
}

// write sends one masked frame, as clients must.
func (s *session) write(op byte, p []byte) error {
	h := []byte{0x80 | op}
	switch n := len(p); {
	case n < 126:
		h = append(h, 0x80|byte(n))
	case n < 1<<16:
		h = binary.BigEndian.AppendUint16(append(h, 0x80|126), uint16(n))
	default:
		h = binary.BigEndian.AppendUint64(append(h, 0x80|127), uint64(n))
	}
	var mask [4]byte
	rand.Read(mask[:])
	h = append(h, mask[:]...)
	for i, b := range p {
		h = append(h, b^mask[i%4])
	}
	_, err := s.conn.Write(h)
	return err
}

// read returns the next text message, answering pings.
func (s *session) read() ([]byte, error) {
	var msg []byte
	for {
		var h [2]byte
		if _, err := io.ReadFull(s.r, h[:]); err != nil {
			return nil, err
		}
		n := uint64(h[1] & 0x7f)
		switch n {
		case 126:
			var b [2]byte
			if _, err := io.ReadFull(s.r, b[:]); err != nil {
				return nil, err
			}
			n = uint64(binary.BigEndian.Uint16(b[:]))
		case 127:
			var b [8]byte
			if _, err := io.ReadFull(s.r, b[:]); err != nil {
				return nil, err
			}
			n = binary.BigEndian.Uint64(b[:])
		}
		if h[1]&0x80 != 0 || n > maxFrame || uint64(len(msg))+n > maxFrame {
			return nil, errors.New("bad frame")
		}
		p := make([]byte, n)
		if _, err := io.ReadFull(s.r, p); err != nil {
			return nil, err
		}
		switch h[0] & 0x0f {
		case 0, 1:
			msg = append(msg, p...)
			if h[0]&0x80 != 0 {
				return msg, nil
			}
		case 8:
			return nil, io.EOF
		case 9:
			if err := s.write(10, p); err != nil {
				return nil, err
			}
		}
	}
}
