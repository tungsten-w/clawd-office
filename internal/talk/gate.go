package talk

import (
	"fmt"
	"net"
	"net/http"
	"strings"
)

// Gate decides who may use the talk routes of the web server: whoever has
// the token and, if Trusted is set, the devices it accepts without one.
// NetBird authenticates every peer (WireGuard), so a source address inside
// the mesh cannot be forged. The daemons always ask for the token; the web
// server adds it itself.
type Gate struct {
	TokenPath string
	Trusted   []*net.IPNet
}

// ParseTrust turns --trust values ("mesh", an IP or a CIDR) into networks.
// mesh is the network of the NetBird interface.
func ParseTrust(list []string, mesh *net.IPNet) ([]*net.IPNet, error) {
	var out []*net.IPNet
	for _, v := range list {
		for _, f := range strings.Split(v, ",") {
			f = strings.TrimSpace(f)
			switch ip := net.ParseIP(f); {
			case f == "":
			case f == "mesh":
				if mesh == nil {
					return nil, fmt.Errorf("--trust mesh: network of the NetBird interface unknown")
				}
				out = append(out, mesh)
			case ip != nil && ip.To4() != nil:
				out = append(out, &net.IPNet{IP: ip.To4(), Mask: net.CIDRMask(32, 32)})
			default:
				_, n, err := net.ParseCIDR(f)
				if err != nil {
					return nil, fmt.Errorf("--trust %q: want mesh, an IPv4 address or a CIDR", f)
				}
				out = append(out, n)
			}
		}
	}
	return out, nil
}

// Authorized is like the function of the same name, trusted devices included.
func (g Gate) Authorized(r *http.Request) (authorized, ok bool) {
	authorized, ok = Authorized(r, g.TokenPath)
	return ok && (authorized || g.trusts(r)), ok
}

func (g Gate) trusts(r *http.Request) bool {
	// The request comes from the user's device, but maybe from another web
	// site open on it. Only our own page can set this header (elsewhere the
	// browser asks first, and we never agree)...
	if _, ours := r.Header[Header]; !ours || !ownHost(r.Host) {
		return false
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	ip := net.ParseIP(host)
	if err != nil || ip == nil {
		return false
	}
	for _, n := range g.Trusted {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

// ownHost refuses foreign domain names: one that was made to resolve to our
// address (DNS rebinding) would pass for our own page.
func ownHost(h string) bool {
	if host, _, err := net.SplitHostPort(h); err == nil {
		h = host
	}
	h = strings.ToLower(strings.TrimSuffix(h, "."))
	return net.ParseIP(h) != nil || (h != "" && !strings.Contains(h, ".")) ||
		strings.HasSuffix(h, ".netbird.cloud") || strings.HasSuffix(h, ".netbird.selfhosted")
}
