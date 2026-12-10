package mailbox

import (
	"context"
	"crypto/x509"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
)

func TestBotSettingsRejectsMissingEncryptionKeyInNonProduction(t *testing.T) {
	svc, repo, call := newCopilotTestHarness(t, nil)
	svc.settings.Production = false
	svc.encryptor = nil

	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)

	// Saving a Feishu webhook without MAILBOX_SECRET_ENCRYPTION_KEY must fail closed even in staging/dev.
	rec := call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"enabled":            true,
		"feishu_webhook_url": "https://open.feishu.cn/open-apis/bot/v2/hook/secret-token-1234",
	})
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("PUT feishu_webhook_url without encryptor status = %d, want 503; body = %s", rec.Code, rec.Body.String())
	}
	if _, exists := repo.botRows[[2]uint{10, 1}]; exists {
		t.Fatalf("bot settings row must not be saved when encryptor is missing")
	}

	// Saving a Feishu signing secret without MAILBOX_SECRET_ENCRYPTION_KEY must also fail closed.
	rec = call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"feishu_secret": "signing-secret-1234",
	})
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("PUT feishu_secret without encryptor status = %d, want 503; body = %s", rec.Code, rec.Body.String())
	}
	if _, exists := repo.botRows[[2]uint{10, 1}]; exists {
		t.Fatalf("bot settings row must not be saved when encryptor is missing")
	}

	// Opening an existing encrypted webhook without encryptor must fail closed.
	repo.botRows[[2]uint{10, 1}] = domain.MailBotSettings{
		OrganizationID:         10,
		UserID:                 1,
		Enabled:                true,
		EncryptedFeishuWebhook: "dev:v1:dGVzdA==",
		FeishuWebhookMasked:    "https://open.feishu.cn/.../****1234",
		Saved:                  true,
	}
	rec = call(owner, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "briefing"})
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("POST test with dev:v1: ciphertext without encryptor status = %d, want 503; body = %s", rec.Code, rec.Body.String())
	}

	// Even when a real encryptor is configured, legacy hardcoded-key dev:v1: ciphertexts must be rejected.
	svcWithKey, repoWithKey, callWithKey := newCopilotTestHarness(t, nil)
	svcWithKey.settings.Production = false
	repoWithKey.botRows[[2]uint{10, 1}] = domain.MailBotSettings{
		OrganizationID:         10,
		UserID:                 1,
		Enabled:                true,
		EncryptedFeishuWebhook: "dev:v1:dGVzdA==",
		FeishuWebhookMasked:    "https://open.feishu.cn/.../****1234",
		Saved:                  true,
	}
	rec = callWithKey(owner, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "briefing"})
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("POST test with dev:v1: ciphertext and real encryptor status = %d, want 503; body = %s", rec.Code, rec.Body.String())
	}
}

func TestFeishuBotSendCardRedactsWebhookURLOnError(t *testing.T) {
	const (
		secretToken = "top-secret-bearer-token-9999"
		webhookURL  = "https://open.feishu.cn/open-apis/bot/v2/hook/" + secretToken
	)

	cases := []struct {
		name     string
		err      error
		wantText string
	}{
		{
			name: "network dial error with internal IP",
			err: &url.Error{
				Op:  "Post",
				URL: webhookURL,
				Err: &net.OpError{Op: "dial", Net: "tcp", Addr: &net.TCPAddr{IP: net.ParseIP("10.0.0.5"), Port: 443}, Err: errors.New("connection refused")},
			},
			wantText: "network request failed",
		},
		{
			name: "timeout error",
			err: &url.Error{
				Op:  "Post",
				URL: webhookURL,
				Err: context.DeadlineExceeded,
			},
			wantText: "request timed out",
		},
		{
			name: "dns lookup error",
			err: &url.Error{
				Op:  "Post",
				URL: webhookURL,
				Err: &net.DNSError{Err: "no such host", Name: "open.feishu.cn", Server: "10.96.0.10:53"},
			},
			wantText: "DNS lookup failed",
		},
		{
			name: "tls certificate error",
			err: &url.Error{
				Op:  "Post",
				URL: webhookURL,
				Err: x509.UnknownAuthorityError{},
			},
			wantText: "TLS handshake failed",
		},
		{
			name: "redirect blocked",
			err: &url.Error{
				Op:  "Post",
				URL: webhookURL,
				Err: errFeishuBotRedirectBlocked,
			},
			wantText: "redirects are not allowed",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			sender := &httpFeishuBotSender{
				client: &http.Client{
					Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
						return nil, tc.err
					}),
				},
			}
			err := sender.SendCard(context.Background(), webhookURL, "", FeishuCard{Title: "Test", Summary: "Hello"}, time.Now())
			if !errors.Is(err, ErrMailBotWebhookFailed) {
				t.Fatalf("err = %v, want ErrMailBotWebhookFailed", err)
			}
			msg := err.Error()
			for _, forbidden := range []string{secretToken, "open.feishu.cn", "10.0.0.5", "10.96.0.10"} {
				if strings.Contains(msg, forbidden) {
					t.Fatalf("SendCard error leaked %q: %s", forbidden, msg)
				}
			}
			if !strings.Contains(msg, tc.wantText) {
				t.Fatalf("SendCard error = %q, want substring %q", msg, tc.wantText)
			}
		})
	}

	// End-to-end HTTP handler check: 502 response must never leak decrypted webhook URL or token.
	svc, _, call := newCopilotTestHarness(t, nil)
	svc.feishuSender = &httpFeishuBotSender{
		client: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				return nil, &url.Error{Op: "Post", URL: r.URL.String(), Err: errors.New("connection reset by peer")}
			}),
		},
	}
	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)
	rec := call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"enabled":            true,
		"feishu_webhook_url": webhookURL,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT bot settings = %d %s", rec.Code, rec.Body.String())
	}
	rec = call(owner, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "briefing"})
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("POST bot test status = %d, want 502; body = %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), secretToken) || strings.Contains(rec.Body.String(), "open.feishu.cn") {
		t.Fatalf("HTTP 502 response leaked webhook URL: %s", rec.Body.String())
	}
}

func TestBotSettingsRejectsSSRFWebhookURLs(t *testing.T) {
	svc, _, call := newCopilotTestHarness(t, nil)
	svc.settings.Production = false
	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)

	badFeishu := []string{
		"https://127.0.0.1/open-apis/bot/v2/hook/abc",
		"https://[::1]/open-apis/bot/v2/hook/abc",
		"https://10.0.0.1/open-apis/bot/v2/hook/abc",
		"https://169.254.169.254/latest/meta-data/",
		"https://kubernetes.default.svc/api",
		"https://evil.example/open-apis/bot/v2/hook/abc",
		"https://open.feishu.cn/other/path",
		"https://open.feishu.cn:8443/open-apis/bot/v2/hook/abc",
		"https://open.feishu.cn/open-apis/bot/v2/hook/abc?extra=1",
		"https://open.feishu.cn/open-apis/bot/v2/hook/../admin",
		"https://open.feishu.cn/open-apis/bot/v2/hook/",
		"http://127.0.0.1:8080/open-apis/bot/v2/hook/abc",
		"http://localhost:8080/open-apis/bot/v2/hook/abc",
		"http://[::1]:8080/open-apis/bot/v2/hook/abc",
	}
	for _, raw := range badFeishu {
		rec := call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
			"feishu_webhook_url": raw,
		})
		if rec.Code != http.StatusUnprocessableEntity {
			t.Fatalf("PUT feishu_webhook_url=%q status = %d, want 422; body = %s", raw, rec.Code, rec.Body.String())
		}
	}

	goodFeishu := []string{
		"https://open.feishu.cn/open-apis/bot/v2/hook/abcd1234-ef56",
		"https://open.larksuite.com/open-apis/bot/v2/hook/abcd1234-ef56",
	}
	for _, raw := range goodFeishu {
		rec := call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
			"feishu_webhook_url": raw,
		})
		if rec.Code != http.StatusOK {
			t.Fatalf("PUT legitimate feishu_webhook_url=%q status = %d, want 200; body = %s", raw, rec.Code, rec.Body.String())
		}
	}

	badWhatsApp := []string{
		"http://127.0.0.1:8080/hook",
		"http://localhost:8080/hook",
		"https://127.0.0.1/hook",
		"https://[::1]/hook",
		"https://[::ffff:127.0.0.1]/hook",
		"https://10.0.0.1/hook",
		"https://169.254.169.254/latest/meta-data/",
		"https://100.64.0.1/hook",
		"https://2130706433/hook",
		"https://0x7f000001/hook",
		"https://localhost/hook",
		"https://kubernetes.default.svc/hook",
		"https://metadata/computeMetadata/v1/",
		"https://kubernetes/api",
		"https://redis:6379/hook",
		"https://fastbuild-api:8025/hook",
		"https://router.home.arpa/hook",
		"https://home.arpa/hook",
		"https://.example.com/hook",
		"https://a..example.com/hook",
	}
	for _, raw := range badWhatsApp {
		rec := call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
			"whatsapp_webhook_url": raw,
		})
		if rec.Code != http.StatusUnprocessableEntity {
			t.Fatalf("PUT whatsapp_webhook_url=%q status = %d, want 422; body = %s", raw, rec.Code, rec.Body.String())
		}
	}

	rec := call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"whatsapp_webhook_url": "https://graph.facebook.com/v20.0/123456/messages",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT legitimate whatsapp_webhook_url status = %d, want 200; body = %s", rec.Code, rec.Body.String())
	}
}

func TestBotSettingsTestEndpointIsRateLimited(t *testing.T) {
	_, _, call := newCopilotTestHarness(t, nil)
	ownerOrg10 := viewerOf(10, 1, domain.OrganizationRoleOwner)
	ownerOrg20 := viewerOf(20, 1, domain.OrganizationRoleOwner)
	ownerOrg30 := viewerOf(30, 1, domain.OrganizationRoleOwner)
	other := viewerOf(10, 2, domain.OrganizationRoleMember)

	for i := range 3 {
		rec := call(ownerOrg10, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "briefing"})
		if rec.Code != http.StatusOK {
			t.Fatalf("org 10 call %d status = %d, want 200; body = %s", i+1, rec.Code, rec.Body.String())
		}
	}
	for i := range 2 {
		rec := call(ownerOrg20, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "briefing"})
		if rec.Code != http.StatusOK {
			t.Fatalf("org 20 call %d status = %d, want 200; body = %s", i+1, rec.Code, rec.Body.String())
		}
	}
	// Rotating Organization-Id must NOT bypass the per-user 5/minute limit.
	rec := call(ownerOrg20, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "briefing"})
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("6th call across orgs status = %d, want 429; body = %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Retry-After") == "" {
		t.Fatalf("expected Retry-After header on 429 response")
	}
	rec = call(ownerOrg30, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "briefing"})
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("org 30 call after quota exhaustion status = %d, want 429; body = %s", rec.Code, rec.Body.String())
	}

	// Independent user in the same org must still be allowed.
	rec = call(other, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "briefing"})
	if rec.Code != http.StatusOK {
		t.Fatalf("other user call status = %d, want 200; body = %s", rec.Code, rec.Body.String())
	}
}

type fakeBotResolver struct {
	ips []net.IP
	err error
}

func (r fakeBotResolver) LookupIPAddr(context.Context, string) ([]net.IPAddr, error) {
	if r.err != nil {
		return nil, r.err
	}
	out := make([]net.IPAddr, 0, len(r.ips))
	for _, ip := range r.ips {
		out = append(out, net.IPAddr{IP: ip})
	}
	return out, nil
}

type recordingBotDialer struct {
	dialed []string
	err    error
}

func (d *recordingBotDialer) DialContext(_ context.Context, _ string, address string) (net.Conn, error) {
	d.dialed = append(d.dialed, address)
	if d.err != nil {
		return nil, d.err
	}
	c1, c2 := net.Pipe()
	_ = c2.Close()
	return c1, nil
}

func TestFeishuBotSenderBlocksPrivateResolvedIPsAndNonAllowlistedURLs(t *testing.T) {
	blockedCases := []struct {
		name string
		ips  []net.IP
	}{
		{name: "loopback IPv4", ips: []net.IP{net.ParseIP("127.0.0.1")}},
		{name: "loopback IPv6", ips: []net.IP{net.ParseIP("::1")}},
		{name: "RFC1918", ips: []net.IP{net.ParseIP("10.0.0.1")}},
		{name: "cloud metadata link-local", ips: []net.IP{net.ParseIP("169.254.169.254")}},
		{name: "CGNAT", ips: []net.IP{net.ParseIP("100.64.0.1")}},
		{name: "IPv4-mapped IPv6 private", ips: []net.IP{net.ParseIP("::ffff:10.0.0.1")}},
		{name: "NAT64 transition", ips: []net.IP{net.ParseIP("64:ff9b::10.0.0.1")}},
		{name: "Teredo transition", ips: []net.IP{net.ParseIP("2001::1")}},
		{name: "mixed public and private rejects all", ips: []net.IP{net.ParseIP("93.184.216.34"), net.ParseIP("127.0.0.1")}},
	}
	for _, tc := range blockedCases {
		t.Run(tc.name, func(t *testing.T) {
			dialer := &recordingBotDialer{}
			policy := &botWebhookNetworkPolicy{
				resolver: fakeBotResolver{ips: tc.ips},
				dialer:   dialer,
			}
			conn, err := policy.DialContext(context.Background(), "tcp", "open.feishu.cn:443")
			if conn != nil {
				_ = conn.Close()
			}
			if !errors.Is(err, errBotWebhookTargetBlocked) {
				t.Fatalf("DialContext(%s) err = %v, want errBotWebhookTargetBlocked", tc.name, err)
			}
			if len(dialer.dialed) != 0 {
				t.Fatalf("DialContext(%s) dialed %v despite blocked IP", tc.name, dialer.dialed)
			}
		})
	}

	// Public IP resolution dials the validated IP literal directly (DNS-rebinding safe).
	dialer := &recordingBotDialer{}
	policy := &botWebhookNetworkPolicy{
		resolver: fakeBotResolver{ips: []net.IP{net.ParseIP("93.184.216.34")}},
		dialer:   dialer,
	}
	conn, err := policy.DialContext(context.Background(), "tcp", "open.feishu.cn:443")
	if err != nil {
		t.Fatalf("DialContext(public) unexpected err = %v", err)
	}
	_ = conn.Close()
	if len(dialer.dialed) != 1 || dialer.dialed[0] != "93.184.216.34:443" {
		t.Fatalf("DialContext(public) dialed = %v, want [93.184.216.34:443]", dialer.dialed)
	}

	// Defense-in-depth: SendCard rejects non-allowlisted webhook URLs before performing any HTTP call.
	called := false
	sender := &httpFeishuBotSender{
		client: &http.Client{
			Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
				called = true
				return nil, errors.New("should not be reached")
			}),
		},
	}
	err = sender.SendCard(context.Background(), "https://169.254.169.254/latest/meta-data/", "", FeishuCard{Title: "Test", Summary: "Hello"}, time.Now())
	if !errors.Is(err, ErrMailBotWebhookFailed) {
		t.Fatalf("SendCard(metadata) err = %v, want ErrMailBotWebhookFailed", err)
	}
	if called {
		t.Fatalf("SendCard must not invoke transport for non-allowlisted webhook URL")
	}
	if strings.Contains(err.Error(), "169.254.169.254") {
		t.Fatalf("SendCard error leaked blocked target URL: %s", err.Error())
	}

	// SendCard using real policy blocks DNS resolving to private IP and returns redacted error.
	privatePolicySender := newHTTPFeishuBotSenderWithPolicy(&botWebhookNetworkPolicy{
		resolver: fakeBotResolver{ips: []net.IP{net.ParseIP("10.0.0.5")}},
		dialer:   &recordingBotDialer{},
	})
	err = privatePolicySender.SendCard(
		context.Background(),
		"https://open.feishu.cn/open-apis/bot/v2/hook/secret-hook-value",
		"",
		FeishuCard{Title: "Test", Summary: "Hello"},
		time.Now(),
	)
	if !errors.Is(err, ErrMailBotWebhookFailed) {
		t.Fatalf("SendCard(private DNS) err = %v, want ErrMailBotWebhookFailed", err)
	}
	if strings.Contains(err.Error(), "secret-hook-value") || strings.Contains(err.Error(), "10.0.0.5") {
		t.Fatalf("SendCard(private DNS) leaked secret or IP: %s", err.Error())
	}
	if !strings.Contains(err.Error(), "webhook target is not allowed") {
		t.Fatalf("SendCard(private DNS) err = %q, want target blocked reason", err.Error())
	}
}

func TestBotSettingsEncryptsAndMasksWhatsAppWebhook(t *testing.T) {
	svc, repo, call := newCopilotTestHarness(t, nil)
	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)

	const (
		waSecretPath  = "secret-token-7788"
		waSecretQuery = "supersecret999"
		waWebhookURL  = "https://hooks.example.com/whatsapp/" + waSecretPath + "?api_key=" + waSecretQuery
	)

	rec := call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"enabled":              true,
		"whatsapp_webhook_url": waWebhookURL,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT whatsapp_webhook_url status = %d, want 200; body = %s", rec.Code, rec.Body.String())
	}
	storedRow := repo.botRows[[2]uint{10, 1}]
	if storedRow.EncryptedWhatsAppWebhook == "" {
		t.Fatalf("expected non-empty encrypted WhatsApp webhook at rest")
	}
	if strings.Contains(storedRow.EncryptedWhatsAppWebhook, waSecretPath) ||
		strings.Contains(storedRow.EncryptedWhatsAppWebhook, waSecretQuery) {
		t.Fatalf("WhatsApp webhook was stored in plaintext: %q", storedRow.EncryptedWhatsAppWebhook)
	}
	decrypted, err := svc.openBotSecret(storedRow.EncryptedWhatsAppWebhook)
	if err != nil || decrypted != waWebhookURL {
		t.Fatalf("openBotSecret = (%q, %v), want (%q, nil)", decrypted, err, waWebhookURL)
	}
	body := rec.Body.String()
	for _, forbidden := range []string{waSecretPath, waSecretQuery, `"whatsapp_webhook_url"`} {
		if strings.Contains(body, forbidden) {
			t.Fatalf("PUT response leaked %q: %s", forbidden, body)
		}
	}
	if !strings.Contains(body, `"has_whatsapp_webhook":true`) {
		t.Fatalf("PUT response missing has_whatsapp_webhook=true: %s", body)
	}
	if !strings.Contains(body, `"whatsapp_webhook_masked":"https://hooks.example.com/.../****7788"`) {
		t.Fatalf("PUT response missing expected masked WhatsApp webhook: %s", body)
	}

	// GET must also return only masked display value and boolean flag.
	rec = call(owner, http.MethodGet, "/v1/mail-bot-settings", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET bot settings status = %d, want 200; body = %s", rec.Code, rec.Body.String())
	}
	body = rec.Body.String()
	for _, forbidden := range []string{waSecretPath, waSecretQuery, `"whatsapp_webhook_url"`} {
		if strings.Contains(body, forbidden) {
			t.Fatalf("GET response leaked %q: %s", forbidden, body)
		}
	}
	if !strings.Contains(body, `"has_whatsapp_webhook":true`) {
		t.Fatalf("GET response missing has_whatsapp_webhook=true: %s", body)
	}

	// Echoing back the masked display value must preserve the stored encrypted webhook.
	rec = call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"whatsapp_webhook_url": "https://hooks.example.com/.../****7788",
	})
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"has_whatsapp_webhook":true`) {
		t.Fatalf("PUT echoed masked WhatsApp URL failed: %d %s", rec.Code, rec.Body.String())
	}

	// Sending empty string clears the stored WhatsApp webhook.
	rec = call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"whatsapp_webhook_url": "",
	})
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"has_whatsapp_webhook":false`) {
		t.Fatalf("PUT clear WhatsApp URL failed: %d %s", rec.Code, rec.Body.String())
	}

	// Missing encryption key must fail closed when saving WhatsApp webhook too.
	svc.encryptor = nil
	rec = call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"whatsapp_webhook_url": waWebhookURL,
	})
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("PUT whatsapp_webhook_url without encryptor status = %d, want 503; body = %s", rec.Code, rec.Body.String())
	}
}

func TestBotSettingsWhatsAppWebhookEncryptedInPostgres(t *testing.T) {
	db := openMigratedPostgres(t)
	repo := NewRepository(db)
	settings := Settings{
		Domain:              "acme.test",
		DailySendLimit:      200,
		MaxMailboxes:        50,
		SecretEncryptionKey: "0123456789abcdef0123456789abcdef",
	}
	svc := NewService(repo, &fakeMemberships{managers: []uint{1}}, nil, nil, nil, repo, nil, nil, nil, &fakeTransport{}, &fakeNotifier{}, settings, nil, nil, nil, nil)
	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)

	const (
		waSecretPath  = "pg-secret-token-7788"
		waSecretQuery = "pg-api-key-999"
		waWebhookURL  = "https://hooks.example.com/whatsapp/" + waSecretPath + "?api_key=" + waSecretQuery
	)
	rawURL := waWebhookURL
	saved, err := svc.UpdateMailBotSettings(context.Background(), owner, UpdateMailBotSettingsInput{
		WhatsAppWebhookURL: &rawURL,
	})
	if err != nil {
		t.Fatalf("UpdateMailBotSettings: %v", err)
	}
	if !saved.HasWhatsAppWebhook() || saved.WhatsAppWebhookMasked != "https://hooks.example.com/.../****7788" {
		t.Fatalf("unexpected saved WhatsApp metadata: has=%v masked=%q", saved.HasWhatsAppWebhook(), saved.WhatsAppWebhookMasked)
	}

	var stored struct {
		EncryptedWhatsAppWebhook string `gorm:"column:encrypted_whatsapp_webhook"`
		WhatsAppWebhookMasked    string `gorm:"column:whatsapp_webhook_masked"`
	}
	if operationErr := db.Raw(
		`SELECT encrypted_whatsapp_webhook, whatsapp_webhook_masked FROM mail_bot_settings WHERE organization_id = ? AND user_id = ?`,
		owner.OrganizationID, owner.UserID,
	).Scan(&stored).Error; operationErr != nil {
		t.Fatalf("query mail_bot_settings: %v", operationErr)
	}
	if stored.EncryptedWhatsAppWebhook == "" {
		t.Fatalf("expected non-empty encrypted_whatsapp_webhook in PostgreSQL")
	}
	if strings.Contains(stored.EncryptedWhatsAppWebhook, waSecretPath) ||
		strings.Contains(stored.EncryptedWhatsAppWebhook, waSecretQuery) {
		t.Fatalf("PostgreSQL stored WhatsApp webhook in plaintext: %q", stored.EncryptedWhatsAppWebhook)
	}
	decrypted, err := svc.openBotSecret(stored.EncryptedWhatsAppWebhook)
	if err != nil || decrypted != waWebhookURL {
		t.Fatalf("openBotSecret from PostgreSQL = (%q, %v), want (%q, nil)", decrypted, err, waWebhookURL)
	}

	var legacyColumnCount int64
	if err := db.Raw(
		`SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'mail_bot_settings' AND column_name = 'whatsapp_webhook_url'`,
	).Scan(&legacyColumnCount).Error; err != nil {
		t.Fatalf("check legacy column: %v", err)
	}
	if legacyColumnCount != 0 {
		t.Fatalf("legacy plaintext column whatsapp_webhook_url still exists in mail_bot_settings")
	}
}
