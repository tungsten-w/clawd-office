package mesh

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/tungsten-w/clawd-office/internal/agentd"
	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/config"
	"github.com/tungsten-w/clawd-office/internal/discovery"
)

func TestAggregatesLocalAndPeers(t *testing.T) {
	// A fake peer daemon on loopback.
	peerSrv := agentd.New(func(now time.Time) (claudestate.Snapshot, error) {
		return claudestate.Snapshot{Host: "copper", Agents: []claudestate.Agent{{SessionID: "p1", Name: "bi-1", Cwd: "/home/u/acme/api", Project: "api", State: claudestate.Working, Tool: "Edit"}}}, nil
	}, 20*time.Millisecond)
	ctx, cancel := context.WithCancel(context.Background())
	go peerSrv.Run(ctx)
	ts := httptest.NewServer(peerSrv.Handler())
	// Cancel first so the aggregator's SSE stream closes, then stop the server.
	defer func() { cancel(); ts.CloseClientConnections(); ts.Close() }()
	host, portS, _ := net.SplitHostPort(ts.Listener.Addr().String())
	port, _ := strconv.Atoi(portS)

	a := New(port, "", "helium", "100.0.0.1")
	a.discover = func(context.Context) ([]discovery.Machine, error) {
		return []discovery.Machine{{Name: "helium", IP: "100.0.0.1", Self: true}, {Name: "copper", IP: host}, {Name: "ghost", IP: "127.0.0.2"}}, nil
	}
	a.cfg.Machines["copper"] = config.Label{Name: "Copper", Service: "acme"}
	a.SetLocal(claudestate.Snapshot{Agents: []claudestate.Agent{{SessionID: "l1", Name: "ga-1", State: claudestate.Idle}}})
	go a.Run(ctx)

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
		v := a.Build(time.Now())
		if len(v.Machines) == 3 && v.Machines[1].Online && len(v.Machines[1].Agents) == 1 {
			if v.Machines[0].Name != "helium" || len(v.Machines[0].Agents) != 1 {
				t.Fatalf("self: %+v", v.Machines[0])
			}
			if v.Machines[1].Title != "Copper" || v.Machines[1].Agents[0].Tool != "Edit" {
				t.Fatalf("peer: %+v", v.Machines[1])
			}
			if v.Machines[2].Online {
				t.Fatal("ghost online")
			}
			// The hub serves the published view.
			rec := httptest.NewRecorder()
			time.Sleep(300 * time.Millisecond)
			a.Hub.ServeJSON(rec, httptest.NewRequest(http.MethodGet, "/mesh", nil))
			var got View
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || len(got.Machines) != 3 {
				t.Fatalf("hub: %v %s", err, rec.Body.String())
			}
			return
		}
	}
	t.Fatalf("peer never came online: %+v", a.Build(time.Now()))
}

func TestRestrictedNetbird(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	a := New(7878, "", "local", "127.0.0.1")
	a.cfg.Fallback = map[string]string{"oxygen": "127.0.0.2", "invalid": "bad"}
	a.discover = func(context.Context) ([]discovery.Machine, error) { return nil, nil }
	a.rediscover(ctx)
	v := a.Build(time.Now())
	if len(v.Machines) != 2 || v.Machines[1].Name != "oxygen" {
		t.Fatal(v)
	}
	a.discover = func(context.Context) ([]discovery.Machine, error) {
		return []discovery.Machine{{Name: "oxygen", IP: "127.0.0.3"}}, nil
	}
	a.rediscover(ctx)
	a.discover = func(context.Context) ([]discovery.Machine, error) { return nil, nil }
	a.rediscover(ctx)
	if addr, _, ok := a.Locate("oxygen"); !ok || addr != "127.0.0.3:7878" {
		t.Fatal(addr)
	}
}
