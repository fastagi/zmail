package mailbox

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const (
	maxBotWebhookURLBytes = 1024
	feishuHookPathPrefix  = "/open-apis/bot/v2/hook/"
)

var (
	errBotWebhookTargetBlocked = errors.New("bot webhook target is not allowed")

	blockedBotWebhookPrefixes = []netip.Prefix{
		netip.MustParsePrefix("0.0.0.0/8"),
		netip.MustParsePrefix("100.64.0.0/10"),
		netip.MustParsePrefix("192.0.0.0/24"),
		netip.MustParsePrefix("192.0.2.0/24"),
		netip.MustParsePrefix("198.18.0.0/15"),
		netip.MustParsePrefix("198.51.100.0/24"),
		netip.MustParsePrefix("203.0.113.0/24"),
		netip.MustParsePrefix("240.0.0.0/4"),
		netip.MustParsePrefix("100::/64"),
		netip.MustParsePrefix("2001:db8::/32"),
		netip.MustParsePrefix("::/96"),
		netip.MustParsePrefix("64:ff9b::/96"),
		netip.MustParsePrefix("64:ff9b:1::/48"),
		netip.MustParsePrefix("2001::/32"),
		netip.MustParsePrefix("2002::/16"),
	}
)

type botWebhookIPResolver interface {
	LookupIPAddr(context.Context, string) ([]net.IPAddr, error)
}

type botWebhookDialer interface {
	DialContext(context.Context, string, string) (net.Conn, error)
}

type botWebhookNetworkPolicy struct {
	resolver botWebhookIPResolver
	dialer   botWebhookDialer
}

func newBotWebhookNetworkPolicy() *botWebhookNetworkPolicy {
	return &botWebhookNetworkPolicy{
		resolver: net.DefaultResolver,
		dialer: &net.Dialer{
			Timeout:   5 * time.Second,
			KeepAlive: 30 * time.Second,
		},
	}
}

func (p *botWebhookNetworkPolicy) resolveAllowed(ctx context.Context, hostname string) ([]netip.Addr, error) {
	if p == nil || p.resolver == nil {
		return nil, errBotWebhookTargetBlocked
	}
	if parsed, err := netip.ParseAddr(hostname); err == nil {
		parsed = parsed.Unmap()
		if !allowedBotWebhookAddress(parsed) {
			return nil, errBotWebhookTargetBlocked
		}
		return []netip.Addr{parsed}, nil
	}
	addresses, err := p.resolver.LookupIPAddr(ctx, hostname)
	if err != nil {
		return nil, fmt.Errorf("resolve bot webhook target: %w", err)
	}
	if len(addresses) == 0 {
		return nil, errBotWebhookTargetBlocked
	}
	result := make([]netip.Addr, 0, len(addresses))
	seen := make(map[netip.Addr]struct{}, len(addresses))
	for _, address := range addresses {
		parsed, ok := netip.AddrFromSlice(address.IP)
		if !ok {
			return nil, errBotWebhookTargetBlocked
		}
		parsed = parsed.Unmap()
		if !allowedBotWebhookAddress(parsed) {
			return nil, errBotWebhookTargetBlocked
		}
		if _, duplicate := seen[parsed]; duplicate {
			continue
		}
		seen[parsed] = struct{}{}
		result = append(result, parsed)
	}
	if len(result) == 0 {
		return nil, errBotWebhookTargetBlocked
	}
	return result, nil
}

// DialContext resolves the target host, rejects any non-public IP address, and dials
// the validated IP literal directly to prevent DNS rebinding.
func (p *botWebhookNetworkPolicy) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	if p == nil || p.dialer == nil {
		return nil, errBotWebhookTargetBlocked
	}
	host, port, err := net.SplitHostPort(address)
	if err != nil || port == "" {
		return nil, errBotWebhookTargetBlocked
	}
	addresses, err := p.resolveAllowed(ctx, host)
	if err != nil {
		return nil, err
	}
	var dialErrors []error
	for _, candidate := range addresses {
		conn, dialErr := p.dialer.DialContext(ctx, network, net.JoinHostPort(candidate.String(), port))
		if dialErr == nil {
			return conn, nil
		}
		dialErrors = append(dialErrors, dialErr)
	}
	return nil, errors.Join(dialErrors...)
}

func allowedBotWebhookAddress(address netip.Addr) bool {
	if !address.IsValid() || address.IsUnspecified() || address.IsMulticast() {
		return false
	}
	if !address.IsGlobalUnicast() || address.IsPrivate() || address.IsLoopback() || address.IsLinkLocalUnicast() {
		return false
	}
	for _, prefix := range blockedBotWebhookPrefixes {
		if prefix.Contains(address) {
			return false
		}
	}
	return true
}

func validateFeishuWebhookURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > maxBotWebhookURLBytes || containsUnsafeBotURLRune(trimmed) {
		return false
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed == nil || !parsed.IsAbs() || parsed.Opaque != "" || parsed.User != nil ||
		parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" || parsed.RawPath != "" {
		return false
	}
	if strings.ToLower(parsed.Scheme) != "https" {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	if host != "open.feishu.cn" && host != "open.larksuite.com" {
		return false
	}
	if port := parsed.Port(); port != "" && port != "443" {
		return false
	}
	if !strings.HasPrefix(parsed.Path, feishuHookPathPrefix) {
		return false
	}
	token := strings.TrimPrefix(parsed.Path, feishuHookPathPrefix)
	if token == "" || strings.Contains(token, "/") || strings.Contains(token, "..") {
		return false
	}
	return true
}

func validateWhatsAppWebhookURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > maxBotWebhookURLBytes || containsUnsafeBotURLRune(trimmed) {
		return false
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed == nil || !parsed.IsAbs() || parsed.Opaque != "" || parsed.User != nil || parsed.Fragment != "" {
		return false
	}
	if strings.ToLower(parsed.Scheme) != "https" {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	if host == "" || strings.HasSuffix(host, ".") || strings.Contains(host, "%") || !asciiBotHostname(host) ||
		botLegacyNumericHost(host) {
		return false
	}
	if port := parsed.Port(); port != "" {
		portNum, parseErr := strconv.ParseUint(port, 10, 16)
		if parseErr != nil || portNum == 0 {
			return false
		}
	}
	if addr, parseErr := netip.ParseAddr(host); parseErr == nil {
		return allowedBotWebhookAddress(addr.Unmap())
	}
	if !strings.Contains(host, ".") || strings.HasPrefix(host, ".") || strings.Contains(host, "..") {
		return false
	}
	if isBlockedInternalBotHostname(host) {
		return false
	}
	return true
}

func isBlockedInternalBotHostname(host string) bool {
	if host == "localhost" || host == "home.arpa" {
		return true
	}
	for _, suffix := range []string{".localhost", ".local", ".internal", ".svc", ".cluster.local", ".home.arpa"} {
		if strings.HasSuffix(host, suffix) {
			return true
		}
	}
	return false
}

func botLegacyNumericHost(hostname string) bool {
	if strings.Contains(hostname, ":") {
		return false
	}
	if _, err := netip.ParseAddr(hostname); err == nil {
		return false
	}
	label := hostname[strings.LastIndexByte(hostname, '.')+1:]
	digits := "0123456789"
	if hex, ok := strings.CutPrefix(label, "0x"); ok {
		label, digits = hex, "0123456789abcdef"
		if label == "" {
			return true
		}
	}
	return label != "" && strings.Trim(label, digits) == ""
}

func asciiBotHostname(value string) bool {
	for _, char := range value {
		if char > unicode.MaxASCII || char <= 0x20 || char == 0x7f {
			return false
		}
	}
	return true
}

func containsUnsafeBotURLRune(value string) bool {
	for _, char := range value {
		if char == '\\' || char <= 0x20 || char == 0x7f {
			return true
		}
	}
	return false
}
