package codexrpc

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// server is a fake app-server: one open thread, "t1". It records requests.
type server struct {
	mu    sync.Mutex
	calls []string
	drop  string // method after which the connection breaks
}

func (f *server) serve(c net.Conn) {
	defer c.Close()
	r := bufio.NewReader(c)
	if _, err := http.ReadRequest(r); err != nil {
		return
	}
	c.Write([]byte("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"))
	for {
		p, err := readMasked(r)
		if err != nil {
			return
		}
		var q struct {
			ID     int
			Method string
			Params json.RawMessage
		}
		json.Unmarshal(p, &q)
		f.mu.Lock()
		f.calls = append(f.calls, q.Method+" "+string(q.Params))
		drop := f.drop == q.Method
		f.mu.Unlock()
		if drop {
			return
		}
		if q.ID == 0 {
			continue
		}
		res := "{}"
		switch q.Method {
		case "thread/loaded/list":
			res = `{"data":["t1"],"nextCursor":null}`
		case "thread/turns/list":
			res = `{"data":[{"id":"turn9","status":"inProgress"}]}`
		}
		// A ping and a notification come first, the answer in two pieces.
		c.Write([]byte{0x89, 1, 'x'})
		send(c, 0x81, `{"method":"thread/status/changed","params":{"pad":"`+strings.Repeat("p", 200)+`"}}`)
		id, _ := json.Marshal(q.ID)
		send(c, 0x01, `{"id":`+string(id)+`,`)
		send(c, 0x80, `"result":`+res+`}`)
	}
}

func send(c net.Conn, op byte, s string) {
	h := []byte{op, byte(len(s))}
	if len(s) > 125 {
		h = []byte{op, 126, byte(len(s) >> 8), byte(len(s))}
	}
	c.Write(append(h, s...))
}

func readMasked(r *bufio.Reader) ([]byte, error) {
	for {
		op, err := r.ReadByte()
		if err != nil {
			return nil, err
		}
		b, _ := r.ReadByte()
		n := int(b & 0x7f)
		if n == 126 {
			hi, _ := r.ReadByte()
			lo, _ := r.ReadByte()
			n = int(hi)<<8 | int(lo)
		}
		var mask [4]byte
		for i := range mask {
			mask[i], _ = r.ReadByte()
		}
		p := make([]byte, n)
		for i := range p {
			x, err := r.ReadByte()
			if err != nil {
				return nil, err
			}
			p[i] = x ^ mask[i%4]
		}
		if op == 0x81 {
			return p, nil
		}
	}
}

func start(t *testing.T) (*server, *Client) {
	f, sock := &server{}, filepath.Join(t.TempDir(), "s.sock")
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go f.serve(c)
		}
	}()
	return f, &Client{Socket: sock}
}

func (f *server) log() string { f.mu.Lock(); defer f.mu.Unlock(); return strings.Join(f.calls, "\n") }

func TestSend(t *testing.T) {
	f, c := start(t)
	ctx := context.Background()
	text := "salut\n" + strings.Repeat("é", 300)
	if err := c.Send(ctx, "t1", text); err != nil {
		t.Fatal(err)
	}
	last := f.log()[strings.LastIndex(f.log(), "\n")+1:]
	var p struct {
		ThreadID string
		Input    []struct{ Type, Text string }
	}
	if err := json.Unmarshal([]byte(strings.TrimPrefix(last, "turn/start ")), &p); err != nil || p.ThreadID != "t1" || p.Input[0].Text != text {
		t.Fatal(err, last)
	}
	for _, k := range []string{"approvalPolicy", "sandbox", "model"} {
		if strings.Contains(last, k) {
			t.Errorf("changes %s of the conversation", k)
		}
	}
	if err := c.Interrupt(ctx, "t1"); err != nil || !strings.Contains(f.log(), `turn/interrupt {"threadId":"t1","turnId":"turn9"}`) {
		t.Fatal(err, f.log())
	}
}

func TestOnlyOpenThreads(t *testing.T) {
	f, c := start(t)
	ctx := context.Background()
	if !c.Loaded(ctx, "t1") || c.Loaded(ctx, "t2") {
		t.Error("loaded")
	}
	if err := c.Send(ctx, "t2", "x"); err == nil || errors.Is(err, ErrUnsure) || strings.Contains(f.log(), "turn/start") {
		t.Error("wrote to a closed conversation", err)
	}
	if err := (&Client{Socket: "/nonexistent"}).Send(ctx, "t1", "x"); err == nil || errors.Is(err, ErrUnsure) {
		t.Error("no server:", err)
	}
}

func TestLostAnswerIsUnsure(t *testing.T) {
	f, c := start(t)
	f.drop = "turn/start"
	if err := c.Send(context.Background(), "t1", "x"); !errors.Is(err, ErrUnsure) {
		t.Fatal(err)
	}
}

func TestSendImage(t *testing.T) {
	f, c := start(t)
	if err := c.Send(context.Background(), "t1", "", "/u/a.png"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(f.log(), `"input":[{"path":"/u/a.png","type":"localImage"}]`) {
		t.Fatal(f.log())
	}
}

func TestSendRecording(t *testing.T) {
	f, c := start(t)
	if err := c.Send(context.Background(), "t1", "", "/u/a.webm"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(f.log(), `"input":[{"path":"/u/a.webm","type":"localAudio"}]`) {
		t.Fatal(f.log())
	}
}

func TestClose(t *testing.T) {
	f, c := start(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // the browser left: it must still come back from the archive
	if err := c.Close(ctx, "t1"); err != nil {
		t.Fatal(err)
	}
	a, b := strings.Index(f.log(), `thread/archive {"threadId":"t1"}`), strings.Index(f.log(), `thread/unarchive {"threadId":"t1"}`)
	if a < 0 || b < a {
		t.Fatal(f.log())
	}
	f, c = start(t)
	if err := c.Close(context.Background(), "t2"); err == nil || strings.Contains(f.log(), "archive") {
		t.Error("archived a conversation that is not open", err)
	}
	f, c = start(t)
	f.drop = "thread/archive"
	if err := c.Close(context.Background(), "t1"); !errors.Is(err, ErrUnsure) || !strings.Contains(f.log(), "thread/unarchive") {
		t.Error("left in the archive", err)
	}
}
