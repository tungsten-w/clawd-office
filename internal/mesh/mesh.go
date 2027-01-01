// Package mesh aggregates the state of every clawd-office daemon of the
// NetBird mesh into one labelled view, for the web office.
package mesh

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"os"
	"reflect"
	"slices"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/tungsten-w/clawd-office/internal/claudestate"
	"github.com/tungsten-w/clawd-office/internal/client"
	"github.com/tungsten-w/clawd-office/internal/config"
	"github.com/tungsten-w/clawd-office/internal/discovery"
	"github.com/tungsten-w/clawd-office/internal/sse"
)

// Agent is a session plus its display label from agents.toml.
type Agent struct {
	claudestate.Agent
	Label config.Label `json:"label"`
}

// Machine is one room of the office.
type Machine struct {
	Name    string  `json:"name"`
	Title   string  `json:"title"`
	Role    string  `json:"role,omitempty"`
	Service string  `json:"service,omitempty"`
	IP      string  `json:"ip"`
	Self    bool    `json:"self"`
	Online  bool    `json:"online"`
	Seen    bool    `json:"seen"`
	Error   string  `json:"error,omitempty"`
	CPU     *int    `json:"cpu,omitempty"` // host CPU use in %, when the daemon sends it
	Agents  []Agent `json:"agents"`
}

// View is the whole mesh.
type View struct {
	Time     time.Time `json:"time"`
	Machines []Machine `json:"machines"`
}

type peer struct {
	machine discovery.Machine
	cancel  context.CancelFunc
	snap    claudestate.Snapshot
	online  bool
	seen    bool
	err     string
}

// Aggregator follows every peer daemon and the local snapshot.
type Aggregator struct {
	Hub     *sse.Hub
	Journal *Journal // optional: records what changes from one view to the next

	port       int
	cfgPath    string
	discover   func(context.Context) ([]discovery.Machine, error)
	selfName   string
	selfIP     string
	cfg        *config.Config
	cfgModTime time.Time

	mu      sync.Mutex
	local   claudestate.Snapshot
	guests  map[string][]claudestate.Agent // see SetGuests
	peers   map[string]*peer               // keyed by NetBird IP
	lastKey []byte
	dirty   chan struct{}
}

// New builds an aggregator. selfIP is this machine's NetBird IP: its state
// comes from SetLocal, never from the network.
func New(port int, cfgPath, selfName, selfIP string) *Aggregator {
	a := &Aggregator{
		Hub: sse.NewHub("mesh"), port: port, cfgPath: cfgPath,
		discover: discovery.Netbird, selfName: selfName, selfIP: selfIP,
		cfg:   &config.Config{Machines: map[string]config.Label{}},
		peers: map[string]*peer{}, dirty: make(chan struct{}, 1),
	}
	a.reloadConfig()
	return a
}

// SetLocal records the local snapshot (called by the agent daemon).
func (a *Aggregator) SetLocal(s claudestate.Snapshot) {
	a.mu.Lock()
	a.local = s
	a.mu.Unlock()
	a.markDirty()
}

// SetGuests records sessions that this server knows of on other machines and
// that their daemons cannot see, by machine.
func (a *Aggregator) SetGuests(g map[string][]claudestate.Agent) {
	a.mu.Lock()
	same := len(g) == 0 && len(a.guests) == 0 || reflect.DeepEqual(g, a.guests)
	a.guests = g
	a.mu.Unlock()
	if !same {
		a.markDirty()
	}
}

func (a *Aggregator) markDirty() {
	select {
	case a.dirty <- struct{}{}:
	default:
	}
}

// Run discovers peers every minute and publishes changes until ctx ends.
func (a *Aggregator) Run(ctx context.Context) {
	a.publish() // serve the local machine right away, before discovery
	a.rediscover(ctx)
	a.publish()
	disc := time.NewTicker(time.Minute)
	defer disc.Stop()
	for {
		select {
		case <-ctx.Done():
			a.mu.Lock()
			for _, p := range a.peers {
				p.cancel()
			}
			a.mu.Unlock()
			return
		case <-disc.C:
			a.reloadConfig()
			a.rediscover(ctx)
			a.markDirty()
		case <-a.dirty:
			// Coalesce bursts of updates.
			time.Sleep(150 * time.Millisecond)
			a.publish()
		}
	}
}

func (a *Aggregator) reloadConfig() {
	if a.cfgPath == "" {
		return
	}
	st, err := os.Stat(a.cfgPath)
	if err != nil || st.ModTime().Equal(a.cfgModTime) {
		return
	}
	if c, err := config.Load(a.cfgPath); err == nil {
		a.mu.Lock()
		a.cfg, a.cfgModTime = c, st.ModTime()
		a.mu.Unlock()
	}
}

func (a *Aggregator) rediscover(ctx context.Context) {
	ms, _ := a.discover(ctx)
	a.mu.Lock()
	defer a.mu.Unlock()
	if len(ms) == 0 && len(a.peers) > 0 {
		// A redacted or unavailable status must not evict known peers.
		return
	}
	ms = discovery.WithFallback(ms, a.cfg.Fallback)
	seen := map[string]bool{}
	for _, m := range ms {
		if m.Self || m.IP == a.selfIP {
			if m.Name != "" {
				a.selfName = m.Name
			}
			continue
		}
		seen[m.IP] = true
		if p, ok := a.peers[m.IP]; ok {
			p.machine = m
			continue
		}
		pctx, cancel := context.WithCancel(ctx)
		p := &peer{machine: m, cancel: cancel}
		a.peers[m.IP] = p
		addr := net.JoinHostPort(m.IP, strconv.Itoa(a.port))
		go client.Stream(pctx, addr, func(u client.Update) {
			a.mu.Lock()
			if u.Err != nil {
				p.online, p.err = false, u.Err.Error()
			} else {
				p.online, p.seen, p.err, p.snap = true, true, "", u.Snapshot
			}
			a.mu.Unlock()
			a.markDirty()
		})
	}
	for ip, p := range a.peers {
		if !seen[ip] {
			p.cancel()
			delete(a.peers, ip)
		}
	}
}

// Build returns the current labelled view.
func (a *Aggregator) Build(now time.Time) View {
	a.mu.Lock()
	defer a.mu.Unlock()
	v := View{Time: now.UTC()}
	v.Machines = append(v.Machines, a.machine(a.selfName, a.selfIP, true, true, true, "", a.local))
	var ps []*peer
	for _, p := range a.peers {
		ps = append(ps, p)
	}
	sort.Slice(ps, func(i, j int) bool { return ps[i].machine.Name < ps[j].machine.Name })
	for _, p := range ps {
		v.Machines = append(v.Machines, a.machine(p.machine.Name, p.machine.IP, false, p.online, p.seen, p.err, p.snap))
	}
	return v
}

func (a *Aggregator) machine(name, ip string, self, online, seen bool, errS string, s claudestate.Snapshot) Machine {
	l := a.cfg.Machine(name)
	m := Machine{Name: name, Title: name, Role: l.Role, Service: l.Service, IP: ip, Self: self,
		Online: online, Seen: seen, Error: errS, Agents: []Agent{}}
	if l.Name != "" {
		m.Title = l.Name
	}
	if !online {
		return m
	}
	m.CPU = s.CPU
	for _, ag := range slices.Concat(s.Agents, a.guests[name]) {
		m.Agents = append(m.Agents, Agent{Agent: ag, Label: a.cfg.AgentTyped(name, ag.Cwd, ag.Name, ag.Project, ag.AgentType)})
	}
	return m
}

func (a *Aggregator) publish() {
	v := a.Build(time.Now())
	if a.Journal != nil {
		a.Journal.Observe(v)
	}
	key, _ := json.Marshal(v.Machines)
	a.mu.Lock()
	same := bytes.Equal(key, a.lastKey)
	a.lastKey = key
	a.mu.Unlock()
	if same && a.Hub.Current() != nil {
		return
	}
	body, _ := json.Marshal(v)
	a.Hub.Publish(body)
}

// Locate returns the NetBird address (ip:port) of the daemon of the named
// machine, and whether it is this machine.
func (a *Aggregator) Locate(name string) (addr string, self, ok bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if name == a.selfName {
		return net.JoinHostPort(a.selfIP, strconv.Itoa(a.port)), true, true
	}
	for _, p := range a.peers {
		if p.machine.Name == name {
			return net.JoinHostPort(p.machine.IP, strconv.Itoa(a.port)), false, true
		}
	}
	return "", false, false
}

// Find returns the labelled view of one session. known is false for a
// machine that is not in the mesh; online tells whether its daemon answers;
// found whether that session is alive on it.
func (a *Aggregator) Find(machine, sid string) (ag Agent, known, online, found bool) {
	for _, m := range a.Build(time.Now()).Machines {
		if m.Name != machine {
			continue
		}
		for _, x := range m.Agents {
			if x.SessionID == sid {
				return x, true, m.Online, true
			}
		}
		return Agent{}, true, m.Online, false
	}
	return Agent{}, false, false, false
}
