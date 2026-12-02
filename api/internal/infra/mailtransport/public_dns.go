package mailtransport

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"sync/atomic"
	"time"
)

const (
	// DefaultPublicDNSTimeout is the default per-lookup timeout for public DNS queries.
	DefaultPublicDNSTimeout = 5 * time.Second
	// MaxPublicDNSTXTRecords caps the number of TXT records returned by LookupTXT.
	MaxPublicDNSTXTRecords = 50
	// MaxPublicDNSTXTBytes caps the total accumulated bytes across TXT strings returned by LookupTXT.
	MaxPublicDNSTXTBytes = 8 * 1024

	maxDNSNameLength  = 253
	maxDNSLabelLength = 63
	defaultDNSPort    = "53"
)

// ErrInvalidDNSName reports that a DNS lookup name failed syntax or character validation.
var ErrInvalidDNSName = errors.New("invalid dns name")

// PublicDNSResolver performs bounded public DNS lookups for domain verification and diagnostics.
type PublicDNSResolver interface {
	LookupTXT(ctx context.Context, name string) ([]string, error)
	LookupMX(ctx context.Context, name string) ([]*net.MX, error)
	LookupCNAME(ctx context.Context, name string) (string, error)
	LookupNS(ctx context.Context, name string) ([]*net.NS, error)
}

type dnsLookupBackend interface {
	LookupTXT(ctx context.Context, name string) ([]string, error)
	LookupMX(ctx context.Context, name string) ([]*net.MX, error)
	LookupCNAME(ctx context.Context, name string) (string, error)
	LookupNS(ctx context.Context, name string) ([]*net.NS, error)
}

type dialContextFunc func(ctx context.Context, network, address string) (net.Conn, error)

// NetPublicDNSResolver resolves public DNS records using Go's net.Resolver with input validation,
// per-lookup timeouts, response bounds, and target normalization.
type NetPublicDNSResolver struct {
	backend   dnsLookupBackend
	timeout   time.Duration
	resolvers []string
}

var _ PublicDNSResolver = (*NetPublicDNSResolver)(nil)

// NewPublicDNSResolver creates a public DNS resolver. When resolvers is non-empty, lookups use
// Go's pure-Go resolver dialing the configured resolver addresses in order with fallback on dial
// failure. When resolvers is empty, net.DefaultResolver is used. Non-positive timeouts default to
// DefaultPublicDNSTimeout.
func NewPublicDNSResolver(resolvers []string, timeout time.Duration) *NetPublicDNSResolver {
	if timeout <= 0 {
		timeout = DefaultPublicDNSTimeout
	}
	normalized := normalizeResolverAddrs(resolvers)
	var backend dnsLookupBackend = net.DefaultResolver
	if len(normalized) > 0 {
		backend = &net.Resolver{
			PreferGo: true,
			Dial:     newFallbackDialer(normalized, nil),
		}
	}
	return &NetPublicDNSResolver{
		backend:   backend,
		timeout:   timeout,
		resolvers: normalized,
	}
}

func newPublicDNSResolverWithBackend(backend dnsLookupBackend, timeout time.Duration) *NetPublicDNSResolver {
	if timeout <= 0 {
		timeout = DefaultPublicDNSTimeout
	}
	return &NetPublicDNSResolver{
		backend: backend,
		timeout: timeout,
	}
}

// ValidateDNSName validates and normalizes a DNS lookup name. It trims a single trailing dot,
// rejects empty names, names longer than 253 bytes, control characters, whitespace, empty labels,
// labels longer than 63 bytes, and characters outside [a-zA-Z0-9_-], and normalizes to lowercase
// ASCII.
func ValidateDNSName(name string) (string, error) {
	trimmed := strings.TrimSuffix(name, ".")
	if trimmed == "" {
		return "", fmt.Errorf("%w: empty name", ErrInvalidDNSName)
	}
	if len(trimmed) > maxDNSNameLength {
		return "", fmt.Errorf("%w: exceeds %d characters", ErrInvalidDNSName, maxDNSNameLength)
	}

	var b strings.Builder
	b.Grow(len(trimmed))
	labelLen := 0
	for i := 0; i < len(trimmed); i++ {
		c := trimmed[i]
		if c == '.' {
			if labelLen == 0 {
				return "", fmt.Errorf("%w: empty label", ErrInvalidDNSName)
			}
			b.WriteByte('.')
			labelLen = 0
			continue
		}
		if c < 0x20 || c == 0x7f {
			return "", fmt.Errorf("%w: control character", ErrInvalidDNSName)
		}
		if !isDNSLabelChar(c) {
			return "", fmt.Errorf("%w: invalid character", ErrInvalidDNSName)
		}
		labelLen++
		if labelLen > maxDNSLabelLength {
			return "", fmt.Errorf("%w: label exceeds %d characters", ErrInvalidDNSName, maxDNSLabelLength)
		}
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}
		b.WriteByte(c)
	}
	if labelLen == 0 {
		return "", fmt.Errorf("%w: empty label", ErrInvalidDNSName)
	}
	return b.String(), nil
}

func isDNSLabelChar(c byte) bool {
	return (c >= 'a' && c <= 'z') ||
		(c >= 'A' && c <= 'Z') ||
		(c >= '0' && c <= '9') ||
		c == '_' ||
		c == '-'
}

// LookupTXT resolves TXT records for name, enforcing MaxPublicDNSTXTRecords and
// MaxPublicDNSTXTBytes across the returned values.
func (r *NetPublicDNSResolver) LookupTXT(ctx context.Context, name string) ([]string, error) {
	normalized, err := ValidateDNSName(name)
	if err != nil {
		return nil, err
	}
	lookupCtx, cancel := r.withTimeout(ctx)
	defer cancel()

	records, err := r.lookupBackend().LookupTXT(lookupCtx, normalized)
	if len(records) == 0 {
		return nil, err
	}

	out := make([]string, 0, min(len(records), MaxPublicDNSTXTRecords))
	totalBytes := 0
	for _, rec := range records {
		if len(out) >= MaxPublicDNSTXTRecords {
			break
		}
		if totalBytes+len(rec) > MaxPublicDNSTXTBytes {
			break
		}
		out = append(out, rec)
		totalBytes += len(rec)
	}
	return out, err
}

// LookupMX resolves MX records for name and normalizes each MX host to lowercase without a
// trailing dot while preserving preference values.
func (r *NetPublicDNSResolver) LookupMX(ctx context.Context, name string) ([]*net.MX, error) {
	normalized, err := ValidateDNSName(name)
	if err != nil {
		return nil, err
	}
	lookupCtx, cancel := r.withTimeout(ctx)
	defer cancel()

	records, err := r.lookupBackend().LookupMX(lookupCtx, normalized)
	if len(records) == 0 {
		return nil, err
	}

	out := make([]*net.MX, 0, len(records))
	for _, mx := range records {
		if mx == nil {
			continue
		}
		out = append(out, &net.MX{
			Host: normalizeDNSTarget(mx.Host),
			Pref: mx.Pref,
		})
	}
	return out, err
}

// LookupCNAME resolves the canonical name for name and normalizes it to lowercase without a
// trailing dot.
func (r *NetPublicDNSResolver) LookupCNAME(ctx context.Context, name string) (string, error) {
	normalized, err := ValidateDNSName(name)
	if err != nil {
		return "", err
	}
	lookupCtx, cancel := r.withTimeout(ctx)
	defer cancel()

	cname, err := r.lookupBackend().LookupCNAME(lookupCtx, normalized)
	if cname == "" {
		return "", err
	}
	return normalizeDNSTarget(cname), err
}

// LookupNS resolves NS records for name and normalizes each NS host to lowercase without a
// trailing dot.
func (r *NetPublicDNSResolver) LookupNS(ctx context.Context, name string) ([]*net.NS, error) {
	normalized, err := ValidateDNSName(name)
	if err != nil {
		return nil, err
	}
	lookupCtx, cancel := r.withTimeout(ctx)
	defer cancel()

	records, err := r.lookupBackend().LookupNS(lookupCtx, normalized)
	if len(records) == 0 {
		return nil, err
	}

	out := make([]*net.NS, 0, len(records))
	for _, ns := range records {
		if ns == nil {
			continue
		}
		out = append(out, &net.NS{
			Host: normalizeDNSTarget(ns.Host),
		})
	}
	return out, err
}

func (r *NetPublicDNSResolver) lookupBackend() dnsLookupBackend {
	if r != nil && r.backend != nil {
		return r.backend
	}
	return net.DefaultResolver
}

func (r *NetPublicDNSResolver) withTimeout(ctx context.Context) (context.Context, context.CancelFunc) {
	if ctx == nil {
		ctx = context.Background()
	}
	timeout := DefaultPublicDNSTimeout
	if r != nil && r.timeout > 0 {
		timeout = r.timeout
	}
	if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) <= timeout {
		return ctx, func() {}
	}
	return context.WithTimeout(ctx, timeout)
}

func normalizeDNSTarget(target string) string {
	return strings.ToLower(strings.TrimSuffix(target, "."))
}

func normalizeResolverAddrs(resolvers []string) []string {
	if len(resolvers) == 0 {
		return nil
	}
	normalized := make([]string, 0, len(resolvers))
	seen := make(map[string]struct{}, len(resolvers))
	for _, raw := range resolvers {
		addr := strings.TrimSpace(raw)
		if addr == "" {
			continue
		}
		if host, port, err := net.SplitHostPort(addr); err == nil {
			if host == "" {
				continue
			}
			if port == "" {
				port = defaultDNSPort
			}
			addr = net.JoinHostPort(host, port)
		} else {
			hostOnly := strings.Trim(addr, "[]")
			if hostOnly == "" {
				continue
			}
			addr = net.JoinHostPort(hostOnly, defaultDNSPort)
		}
		if _, dup := seen[addr]; dup {
			continue
		}
		seen[addr] = struct{}{}
		normalized = append(normalized, addr)
	}
	return normalized
}

func newFallbackDialer(resolvers []string, dial dialContextFunc) dialContextFunc {
	if dial == nil {
		var d net.Dialer
		dial = d.DialContext
	}
	addrs := append([]string(nil), resolvers...)
	var next atomic.Uint64
	return func(ctx context.Context, network, _ string) (net.Conn, error) {
		if len(addrs) == 0 {
			return nil, errors.New("no dns resolvers configured")
		}
		start := int((next.Add(1) - 1) % uint64(len(addrs)))
		var lastErr error
		for i := 0; i < len(addrs); i++ {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			addr := addrs[(start+i)%len(addrs)]
			conn, err := dial(ctx, network, addr)
			if err == nil {
				return conn, nil
			}
			lastErr = err
		}
		return nil, lastErr
	}
}
