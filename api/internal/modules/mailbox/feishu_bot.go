package mailbox

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/modules/mailbox/triage"
	"github.com/fastagi/zmail/api/pkg/tracedhttp"
)

const (
	// FeishuRedactedSecretNotice replaces any mail snippet that contains OTP codes or magic sign-in links.
	FeishuRedactedSecretNotice = "\u6536\u5230\u4e00\u6761\u5b89\u5168\u9a8c\u8bc1\u7801/\u767b\u5f55\u90ae\u4ef6\uff0c\u8bf7\u672c\u4eba\u5728 Zmail \u5ba2\u6237\u7aef\u67e5\u770b\u3002"

	feishuRequestTimeout   = 10 * time.Second
	maxFeishuResponseBytes = 64 * 1024
)

// ErrMailBotWebhookFailed indicates an outbound Feishu bot webhook call failed.
var ErrMailBotWebhookFailed = errors.New("mail bot webhook delivery failed")

var errFeishuBotRedirectBlocked = errors.New("redirects are not allowed")

// FeishuCardPreview is the safe summary returned to the UI when testing a bot card.
type FeishuCardPreview struct {
	Title   string `json:"title"`
	Summary string `json:"summary"`
}

// FeishuCard describes one Feishu interactive message card.
type FeishuCard struct {
	Title          string
	HeaderTemplate string
	Summary        string
	Note           string
}

type feishuBotSender interface {
	SendCard(ctx context.Context, webhookURL, secret string, card FeishuCard, now time.Time) error
}

type httpFeishuBotSender struct {
	client *http.Client
}

func newHTTPFeishuBotSender() *httpFeishuBotSender {
	return newHTTPFeishuBotSenderWithPolicy(newBotWebhookNetworkPolicy())
}

func newHTTPFeishuBotSenderWithPolicy(policy *botWebhookNetworkPolicy) *httpFeishuBotSender {
	if policy == nil {
		policy = newBotWebhookNetworkPolicy()
	}
	transport := &http.Transport{
		Proxy:                 nil,
		DialContext:           policy.DialContext,
		DisableKeepAlives:     true,
		ForceAttemptHTTP2:     false,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: feishuRequestTimeout,
		TLSClientConfig: &tls.Config{
			MinVersion: tls.VersionTLS12,
		},
	}
	return &httpFeishuBotSender{
		client: &http.Client{
			Transport: tracedhttp.NewTransport(transport, "feishu_bot"),
			Timeout:   feishuRequestTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return errFeishuBotRedirectBlocked
			},
		},
	}
}

// computeFeishuSign computes Feishu's custom bot HMAC-SHA256 signature:
// base64(hmac_sha256(key = timestamp + "\n" + secret, msg = "")).
func computeFeishuSign(timestamp, secret string) string {
	stringToSign := timestamp + "\n" + secret
	mac := hmac.New(sha256.New, []byte(stringToSign))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func buildFeishuInteractivePayload(card FeishuCard, secret string, now time.Time) map[string]any {
	template := card.HeaderTemplate
	if template == "" {
		template = "blue"
	}
	elements := []any{
		map[string]any{
			"tag": "div",
			"text": map[string]any{
				"tag":     "lark_md",
				"content": card.Summary,
			},
		},
	}
	if strings.TrimSpace(card.Note) != "" {
		elements = append(elements, map[string]any{
			"tag": "note",
			"elements": []any{
				map[string]any{
					"tag":     "plain_text",
					"content": card.Note,
				},
			},
		})
	}
	payload := map[string]any{
		"msg_type": "interactive",
		"card": map[string]any{
			"config": map[string]any{
				"wide_screen_mode": true,
			},
			"header": map[string]any{
				"template": template,
				"title": map[string]any{
					"tag":     "plain_text",
					"content": card.Title,
				},
			},
			"elements": elements,
		},
	}
	if strings.TrimSpace(secret) != "" {
		ts := strconv.FormatInt(now.UTC().Unix(), 10)
		payload["timestamp"] = ts
		payload["sign"] = computeFeishuSign(ts, secret)
	}
	return payload
}

func (s *httpFeishuBotSender) SendCard(ctx context.Context, webhookURL, secret string, card FeishuCard, now time.Time) error {
	if s == nil || s.client == nil || strings.TrimSpace(webhookURL) == "" {
		return ErrMailBotWebhookFailed
	}
	if !validateFeishuWebhookURL(webhookURL) {
		return fmt.Errorf("%w: webhook target is not allowed", ErrMailBotWebhookFailed)
	}
	raw, err := json.Marshal(buildFeishuInteractivePayload(card, secret, now))
	if err != nil {
		return fmt.Errorf("%w: failed to encode card", ErrMailBotWebhookFailed)
	}
	reqCtx, cancel := context.WithTimeout(ctx, feishuRequestTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, webhookURL, bytes.NewReader(raw))
	if err != nil {
		return fmt.Errorf("%w: invalid webhook request", ErrMailBotWebhookFailed)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := s.client.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %s", ErrMailBotWebhookFailed, classifyFeishuBotError(err))
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, maxFeishuResponseBytes)) //nolint:errcheck // the status code decides; a short body only skips the error-code check
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return fmt.Errorf("%w: HTTP %d", ErrMailBotWebhookFailed, resp.StatusCode)
	}
	if len(bytes.TrimSpace(body)) > 0 {
		var status struct {
			Code *int `json:"code"`
		}
		if json.Unmarshal(body, &status) == nil && status.Code != nil && *status.Code != 0 {
			return fmt.Errorf("%w: feishu code %d", ErrMailBotWebhookFailed, *status.Code)
		}
	}
	return nil
}

// classifyFeishuBotError maps outbound transport failures to fixed opaque strings so the
// decrypted webhook URL (which contains the bearer hook token) and internal network details
// never enter returned errors or logs.
func classifyFeishuBotError(err error) string {
	if errors.Is(err, errFeishuBotRedirectBlocked) {
		return "redirects are not allowed"
	}
	if errors.Is(err, errBotWebhookTargetBlocked) {
		return "webhook target is not allowed"
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "request timed out"
	}
	var urlErr *url.Error
	if errors.As(err, &urlErr) && urlErr.Timeout() {
		return "request timed out"
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return "request timed out"
	}
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		return "DNS lookup failed"
	}
	var (
		unknownAuthErr x509.UnknownAuthorityError
		certInvalidErr x509.CertificateInvalidError
		hostnameErr    x509.HostnameError
		recordHdrErr   tls.RecordHeaderError
		certVerifyErr  *tls.CertificateVerificationError
	)
	if errors.As(err, &unknownAuthErr) ||
		errors.As(err, &certInvalidErr) ||
		errors.As(err, &hostnameErr) ||
		errors.As(err, &recordHdrErr) ||
		errors.As(err, &certVerifyErr) {
		return "TLS handshake failed"
	}
	return "network request failed"
}

var feishuLarkMDReplacer = strings.NewReplacer(
	"&", "&#38;",
	"<", "&#60;",
	">", "&#62;",
	"[", "&#91;",
	"]", "&#93;",
	"(", "&#40;",
	")", "&#41;",
	"*", "&#42;",
	"_", "&#95;",
	"~", "&#126;",
	"`", "&#96;",
	"\\", "&#92;",
	"!", "&#33;",
	"#", "&#35;",
	"|", "&#124;",
)

// sanitizeFeishuPlainText collapses control characters and whitespace runs to a single line.
func sanitizeFeishuPlainText(raw string) string {
	cleaned := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, raw)
	return strings.Join(strings.Fields(cleaned), " ")
}

// escapeFeishuLarkMD neutralizes newlines, control characters, and Feishu lark_md / HTML tag
// syntax on untrusted text before interpolating it into a Feishu interactive card's lark_md block.
func escapeFeishuLarkMD(raw string) string {
	return feishuLarkMDReplacer.Replace(sanitizeFeishuPlainText(raw))
}

// BuildFeishuNewMailCard formats an inbound email into a Feishu interactive card with strict
// SecretMasker protection: if any OTP, verification code, or sensitive magic link is detected,
// the raw secret or link is never placed anywhere in the card.
func BuildFeishuNewMailCard(mailboxAddress string, message *domain.MailMessage) FeishuCard {
	if message == nil {
		return FeishuCard{
			Title:          "Zmail \u65b0\u90ae\u4ef6\u63d0\u9192",
			HeaderTemplate: "blue",
			Summary:        "\u6682\u65e0\u65b0\u90ae\u4ef6\u3002",
			Note:           "Zmail AI \u5e55\u50da\u957f",
		}
	}
	masked := maskMessageSecrets(message)

	sender := message.FromAddress
	if message.FromName != "" {
		sender = message.FromName + " <" + message.FromAddress + ">"
	}
	sender, senderMasked := maskSecretsInText(sender)
	safeMailboxAddress := sanitizeFeishuPlainText(mailboxAddress)
	safeSender := escapeFeishuLarkMD(sender)
	plain, extraMasked := maskedPlainBody(masked)

	if masked.Masked || senderMasked || extraMasked {
		title := "Zmail \u5b89\u5168\u90ae\u4ef6\u63d0\u9192"
		if safeMailboxAddress != "" {
			title = "Zmail \u5b89\u5168\u90ae\u4ef6\u63d0\u9192 · " + safeMailboxAddress
		}
		summary := FeishuRedactedSecretNotice
		if safeSender != "" {
			summary = fmt.Sprintf("**\u53d1\u4ef6\u4eba\uff1a** %s\n%s", safeSender, FeishuRedactedSecretNotice)
		}
		return FeishuCard{
			Title:          title,
			HeaderTemplate: "orange",
			Summary:        summary,
			Note:           "\u5b89\u5168\u7ea2\u7ebf\u4fdd\u62a4\uff1a\u654f\u611f\u9a8c\u8bc1\u7801\u4e0e\u767b\u5f55\u94fe\u63a5\u5df2\u81ea\u52a8\u62e6\u622a",
		}
	}

	subject := sanitizeFeishuPlainText(masked.Subject)
	if subject == "" {
		subject = "(\u65e0\u4e3b\u9898)"
	}
	snippet := inboxSnippet(plain)
	if snippet == "" {
		snippet = "(\u65e0\u6b63\u6587\u9884\u89c8)"
	}
	var lines []string
	if safeMailboxAddress != "" {
		lines = append(lines, "**\u6536\u4ef6\u7bb1\uff1a** "+escapeFeishuLarkMD(safeMailboxAddress))
	}
	if safeSender != "" {
		lines = append(lines, "**\u53d1\u4ef6\u4eba\uff1a** "+safeSender)
	}
	lines = append(lines, "**\u6458\u8981\uff1a** "+escapeFeishuLarkMD(snippet))
	return FeishuCard{
		Title:          "\u65b0\u90ae\u4ef6 · " + triage.CutRunes(subject, 80),
		HeaderTemplate: "blue",
		Summary:        strings.Join(lines, "\n"),
		Note:           "Zmail AI \u5e55\u50da\u957f",
	}
}
