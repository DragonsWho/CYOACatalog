package main

// HTTP client for links users paste (desk picture links): the dialer refuses loopback, private and
// link-local addresses (incl. the droplet metadata 169.254.169.254), so a link can't make the server
// fetch from its own network. Same rules as tools/cyoa-helper/netguard.go.

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"time"
)

var errPrivateAddr = errors.New("refusing to connect to a local/private network address")

func publicIP(ip net.IP) bool {
	return !(ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() ||
		ip.IsUnspecified() || ip.IsMulticast() || ip.IsInterfaceLocalMulticast())
}

func guardedDialer() func(ctx context.Context, network, addr string) (net.Conn, error) {
	d := &net.Dialer{Timeout: 15 * time.Second}
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, err
		}
		ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
		if err != nil {
			return nil, err
		}
		if len(ips) == 0 {
			return nil, fmt.Errorf("no address for %s", host)
		}
		for _, ip := range ips {
			if !publicIP(ip.IP) {
				return nil, errPrivateAddr
			}
		}
		// Dial the address we checked, not a second lookup (DNS rebinding).
		return d.DialContext(ctx, network, net.JoinHostPort(ips[0].IP.String(), port))
	}
}

// publicHTTPClient: no proxy (a proxy would dial for us), web schemes only on redirects.
func publicHTTPClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout:   timeout,
		Transport: &http.Transport{DialContext: guardedDialer(), Proxy: nil, TLSHandshakeTimeout: 15 * time.Second},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too many redirects")
			}
			if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
				return errors.New("redirect to a non-web address")
			}
			return nil
		},
	}
}
