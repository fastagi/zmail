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
