// Package discovery lists the machines of the NetBird mesh using
// `netbird status --json`.
package discovery

import (
	"context"
	"encoding/json"
	"net/netip"
	"os/exec"
	"sort"
	"strings"
	"time"
)

// Machine is a mesh member that may run a clawd-office agent.
type Machine struct {
	Name   string // first label of the NetBird FQDN, e.g. "neon"
	FQDN   string
	IP     string // NetBird IPv4, no prefix length
	Status string // NetBird peer status: Connected, Idle, Connecting...
	Self   bool
}

type statusJSON struct {
	NetbirdIP string `json:"netbirdIp"`
	FQDN      string `json:"fqdn"`
	Peers     struct {
		Details []struct {
			FQDN      string `json:"fqdn"`
			NetbirdIP string `json:"netbirdIp"`
			Status    string `json:"status"`
		} `json:"details"`
	} `json:"peers"`
}

// Netbird runs `netbird status --json` and parses it. Self comes first,
// then peers sorted by name.
func Netbird(ctx context.Context) ([]Machine, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "netbird", "status", "--json").Output()
	if err != nil {
		return nil, err
	}
	return Parse(out)
}

// Parse decodes the JSON printed by `netbird status --json`.
func Parse(b []byte) ([]Machine, error) {
	var s statusJSON
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, err
	}
	var out []Machine
	if ip := stripPrefix(s.NetbirdIP); ip != "" {
		out = append(out, Machine{Name: shortName(s.FQDN), FQDN: s.FQDN, IP: ip, Status: "Self", Self: true})
	}
	var peers []Machine
	for _, p := range s.Peers.Details {
		ip := stripPrefix(p.NetbirdIP)
		if ip == "" {
			continue
		}
		peers = append(peers, Machine{Name: shortName(p.FQDN), FQDN: p.FQDN, IP: ip, Status: p.Status})
	}
	sort.Slice(peers, func(i, j int) bool { return peers[i].Name < peers[j].Name })
	return append(out, peers...), nil
}

func stripPrefix(ip string) string {
	ip, _, _ = strings.Cut(ip, "/")
	return ip
}

func shortName(fqdn string) string {
	n, _, _ := strings.Cut(fqdn, ".")
	return n
}

// WithFallback handles NetBird's restricted status response, which can
// succeed while reporting neither the local IP nor any peers. Never mix
// stale configured addresses into a live peer list.
func WithFallback(ms []Machine, fallback map[string]string) []Machine {
	if len(ms) != 0 {
		return ms
	}
	var names []string
	for name := range fallback {
		names = append(names, name)
	}
	sort.Strings(names)
	seen := map[string]bool{}
	for _, name := range names {
		ip, err := netip.ParseAddr(fallback[name])
		if name == "" || err != nil || !ip.Is4() || seen[ip.String()] {
			continue
		}
		seen[ip.String()] = true
		ms = append(ms, Machine{Name: name, IP: ip.String()})
	}
	return ms
}
