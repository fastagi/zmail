package mailbox

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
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
	FeishuRedactedSecretNotice = "收到一条安全验证码/登录邮件，请本人在 Zmail 客户端查看。"

	feishuRequestTimeout   = 10 * time.Second
	maxFeishuResponseBytes = 64 * 1024
)

// ErrMailBotWebhookFailed indicates an outbound Feishu bot webhook call failed.
var ErrMailBotWebhookFailed = errors.New("mail bot webhook delivery failed")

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
	transport := &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   5 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		MaxIdleConns:          20,
		MaxIdleConnsPerHost:   5,
		IdleConnTimeout:       60 * time.Second,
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
				return fmt.Errorf("%w: redirects are not allowed", ErrMailBotWebhookFailed)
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
	raw, err := json.Marshal(buildFeishuInteractivePayload(card, secret, now))
	if err != nil {
		return fmt.Errorf("%w: encode card: %v", ErrMailBotWebhookFailed, err)
	}
	reqCtx, cancel := context.WithTimeout(ctx, feishuRequestTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, webhookURL, bytes.NewReader(raw))
	if err != nil {
		return fmt.Errorf("%w: build request: %v", ErrMailBotWebhookFailed, err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := s.client.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrMailBotWebhookFailed, err)
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, maxFeishuResponseBytes))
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
			Title:          "Zmail 新邮件提醒",
			HeaderTemplate: "blue",
			Summary:        "暂无新邮件。",
			Note:           "Zmail AI 幕僚长",
		}
	}
	// Always treat bot push content as inbound-sensitive so even test/synthetic messages are masked.
	probe := *message
	probe.Direction = domain.MailDirectionInbound
	masked := maskInboundSecrets(&probe)

	sender := probe.FromAddress
	if probe.FromName != "" {
		sender = probe.FromName + " <" + probe.FromAddress + ">"
	}
	sender, senderMasked := maskSecretsInText(sender)
	safeMailboxAddress := sanitizeFeishuPlainText(mailboxAddress)
	safeSender := escapeFeishuLarkMD(sender)

	if masked.Masked || senderMasked {
		title := "Zmail 安全邮件提醒"
		if safeMailboxAddress != "" {
			title = "Zmail 安全邮件提醒 · " + safeMailboxAddress
		}
		summary := FeishuRedactedSecretNotice
		if safeSender != "" {
			summary = fmt.Sprintf("**发件人：** %s\n%s", safeSender, FeishuRedactedSecretNotice)
		}
		return FeishuCard{
			Title:          title,
			HeaderTemplate: "orange",
			Summary:        summary,
			Note:           "安全红线保护：敏感验证码与登录链接已自动拦截",
		}
	}

	subject := sanitizeFeishuPlainText(masked.Subject)
	if subject == "" {
		subject = "(无主题)"
	}
	plain := strings.TrimSpace(masked.TextBody)
	if plain == "" {
		plain = triage.HTMLText(masked.HTMLBody)
	}
	snippet := inboxSnippet(plain)
	if snippet == "" {
		snippet = "(无正文预览)"
	}
	var lines []string
	if safeMailboxAddress != "" {
		lines = append(lines, "**收件箱：** "+escapeFeishuLarkMD(safeMailboxAddress))
	}
	if safeSender != "" {
		lines = append(lines, "**发件人：** "+safeSender)
	}
	lines = append(lines, "**摘要：** "+escapeFeishuLarkMD(snippet))
	return FeishuCard{
		Title:          "新邮件 · " + triage.CutRunes(subject, 80),
		HeaderTemplate: "blue",
		Summary:        strings.Join(lines, "\n"),
		Note:           "Zmail AI 幕僚长",
	}
}
