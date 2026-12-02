package mailtransport

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/fastagi/zmail/api/internal/infra/config"
)

func cloudflareAgainst(t *testing.T, handler http.HandlerFunc) *Cloudflare {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	return newCloudflare(config.MailboxConfig{
		CloudflareAccountID: "acct123",
		CloudflareAPIToken:  "token-value",
		RequestTimeout:      2 * time.Second,
	}, server.Client(), server.URL)
}

func TestCloudflareSendsTheDocumentedRequest(t *testing.T) {
	var (
		path, authorization string
		body                map[string]any
	)
	transport := cloudflareAgainst(t, func(w http.ResponseWriter, r *http.Request) {
		path, authorization = r.URL.Path, r.Header.Get("Authorization")
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &body)
		_, _ = w.Write([]byte(`{"success":true,"errors":[],"result":{"message_id":"<abc123@mail.example>","delivered":["bob@example.com"],"permanent_bounces":[],"queued":["amy@example.org"],"suppressed_recipients":[]}}`))
	})

	result, err := transport.Send(context.Background(), Message{
		FromAddress: "hello@mail.example", FromName: "Hello",
		To: []string{"bob@example.com"}, Cc: []string{"amy@example.org"},
		Subject: "Hi", TextBody: "text", HTMLBody: "<p>html</p>", InReplyTo: "prev@example.com",
	})
	if err != nil {
		t.Fatalf("Send: %v", err)
	}
	if result.MessageID != "abc123@mail.example" || len(result.Delivered) != 1 || len(result.Queued) != 1 {
		t.Fatalf("result = %+v; want the provider's id without brackets and its recipient lists", result)
	}
	if path != "/accounts/acct123/email/sending/send" || authorization != "Bearer token-value" {
		t.Fatalf("request = %s, %q", path, authorization)
	}
	from, _ := body["from"].(map[string]any)
	if from["address"] != "hello@mail.example" || from["name"] != "Hello" {
		t.Fatalf("from = %v", body["from"])
	}
	headers, _ := body["headers"].(map[string]any)
	if headers["In-Reply-To"] != "<prev@example.com>" || headers["References"] != "<prev@example.com>" {
		t.Fatalf("headers = %v", body["headers"])
	}
	if body["subject"] != "Hi" || body["text"] != "text" || body["html"] != "<p>html</p>" {
		t.Fatalf("body = %v", body)
	}
	if to, _ := body["to"].([]any); len(to) != 1 || to[0] != "bob@example.com" {
		t.Fatalf("to = %v", body["to"])
	}
	if _, present := body["message_id"]; present {
		t.Fatalf("body carries a provider-controlled field: %v", body)
	}
}

func TestCloudflareMapsProviderFailures(t *testing.T) {
	cases := []struct {
		name      string
		status    int
		body      string
		code      string
		permanent bool
	}{
		{"documented error", http.StatusForbidden, `{"success":false,"errors":[{"code":10203,"message":"email.sending.error.email.sending_disabled"}],"result":null}`, "email.sending.error.email.sending_disabled", true},
		{"throttled is retryable", http.StatusTooManyRequests, `{"success":false,"errors":[{"code":10004,"message":"email.sending.error.throttled"}]}`, "email.sending.error.throttled", false},
		{"free-form reason is not stored", http.StatusBadRequest, `{"success":false,"errors":[{"code":1,"message":"Recipient bob@example.com rejected!"}]}`, "provider.http_400", true},
		{"server error", http.StatusInternalServerError, `oops`, "provider.http_500", false},
		{"success flag false on 200", http.StatusOK, `{"success":false,"errors":[{"code":2,"message":"email.sending.error.internal"}]}`, "email.sending.error.internal", false},
		{"unreadable success body", http.StatusOK, `not json`, failureInvalidResponse, false},
		{"missing result", http.StatusOK, `{"success":true}`, failureInvalidResponse, false},
		{"every recipient bounced", http.StatusOK, `{"success":true,"result":{"delivered":[],"permanent_bounces":["bob@example.com"],"queued":[]}}`, failurePermanentBounce, true},
		{"oversized body", http.StatusOK, strings.Repeat("x", maxProviderResponseBytes+1), failureResponseTooLarge, false},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			transport := cloudflareAgainst(t, func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(test.status)
				_, _ = w.Write([]byte(test.body))
			})
			_, err := transport.Send(context.Background(), Message{FromAddress: "a@mail.example", To: []string{"b@example.com"}, Subject: "s", TextBody: "t"})
			var transportErr *Error
			if !errors.As(err, &transportErr) {
				t.Fatalf("error = %v; want *Error", err)
			}
			if transportErr.Code != test.code || transportErr.Permanent != test.permanent {
				t.Fatalf("error = %+v; want code %q permanent %v", transportErr, test.code, test.permanent)
			}
		})
	}
}

func TestCloudflareFailoverEligibilityThroughSend(t *testing.T) {
	cases := []struct {
		name             string
		status           int
		body             string
		wantPermanent    bool
		wantRateLimited  bool
		wantFailover     bool
	}{
		{
			name:            "400 with quota word in rejection never fails over",
			status:          http.StatusBadRequest,
			body:            `{"success":false,"errors":[{"code":1001,"message":"Mailbox quota exceeded"}]}`,
			wantPermanent:   true,
			wantRateLimited: false,
			wantFailover:    false,
		},
		{
			name:            "422 with rate limit text never fails over",
			status:          http.StatusUnprocessableEntity,
			body:            `{"success":false,"errors":[{"code":1002,"message":"rate limit header invalid"}]}`,
			wantPermanent:   true,
			wantRateLimited: false,
			wantFailover:    false,
		},
		{
			name:            "429 Too Many Requests is failover-eligible",
			status:          http.StatusTooManyRequests,
			body:            `{"success":false,"errors":[{"code":10004,"message":"email.sending.error.throttled"}]}`,
			wantPermanent:   false,
			wantRateLimited: true,
			wantFailover:    true,
		},
		{
			name:            "403 with account daily quota error is failover-eligible",
			status:          http.StatusForbidden,
			body:            `{"success":false,"errors":[{"code":10005,"message":"Daily sending quota exceeded"}]}`,
			wantPermanent:   false,
			wantRateLimited: true,
			wantFailover:    true,
		},
		{
			name:            "403 with sending disabled is permanent and never fails over",
			status:          http.StatusForbidden,
			body:            `{"success":false,"errors":[{"code":10203,"message":"email.sending.error.email.sending_disabled"}]}`,
			wantPermanent:   true,
			wantRateLimited: false,
			wantFailover:    false,
		},
		{
			name:            "500 server error is failover-eligible",
			status:          http.StatusInternalServerError,
			body:            `{"success":false,"errors":[{"code":500,"message":"internal"}]}`,
			wantPermanent:   false,
			wantRateLimited: false,
			wantFailover:    true,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			transport := cloudflareAgainst(t, func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			})
			_, err := transport.Send(context.Background(), Message{
				FromAddress: "a@mail.example",
				To:          []string{"b@example.com"},
				Subject:     "s",
				TextBody:    "t",
			})
			var te *Error
			if !errors.As(err, &te) {
				t.Fatalf("err = %v; want *Error", err)
			}
			if te.StatusCode != tc.status {
				t.Errorf("StatusCode = %d; want %d", te.StatusCode, tc.status)
			}
			if te.Permanent != tc.wantPermanent {
				t.Errorf("Permanent = %v; want %v", te.Permanent, tc.wantPermanent)
			}
			if te.RateLimited != tc.wantRateLimited {
				t.Errorf("RateLimited = %v; want %v", te.RateLimited, tc.wantRateLimited)
			}
			if te.FailoverEligible() != tc.wantFailover {
				t.Errorf("FailoverEligible() = %v; want %v", te.FailoverEligible(), tc.wantFailover)
			}
		})
	}
}

func TestCloudflareReportsWhoWasRefusedWhenNobodyIsAccepted(t *testing.T) {
	transport := cloudflareAgainst(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"success":true,"result":{"message_id":"m1@mail.example","delivered":[],"permanent_bounces":[],"queued":[],"suppressed_recipients":["b@example.com"]}}`))
	})
	result, err := transport.Send(context.Background(), Message{FromAddress: "a@mail.example", To: []string{"b@example.com"}, Subject: "s", TextBody: "t"})
	var transportErr *Error
	if !errors.As(err, &transportErr) || transportErr.Code != failureSuppressed || !transportErr.Permanent {
		t.Fatalf("error = %v; want a permanent %q", err, failureSuppressed)
	}
	if len(result.Suppressed) != 1 || result.MessageID != "m1@mail.example" {
		t.Fatalf("result = %+v; the refusal must still name the recipient", result)
	}
}

func TestCloudflareIgnoresAnUnusableMessageID(t *testing.T) {
	for _, id := range []string{"", "has space@x", "<a@b> <c@d>"} {
		if got := normalizeProviderMessageID(id); got != "" {
			t.Fatalf("normalizeProviderMessageID(%q) = %q; want empty", id, got)
		}
	}
}

func TestCloudflareAcceptsQueuedDelivery(t *testing.T) {
	transport := cloudflareAgainst(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"success":true,"result":{"delivered":[],"permanent_bounces":[],"queued":["b@example.com"]}}`))
	})
	if _, err := transport.Send(context.Background(), Message{FromAddress: "a@mail.example", To: []string{"b@example.com"}, Subject: "s", TextBody: "t"}); err != nil {
		t.Fatalf("Send: %v", err)
	}
}

func TestCloudflareReportsAnUnreachableProvider(t *testing.T) {
	transport := cloudflareAgainst(t, func(http.ResponseWriter, *http.Request) {})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := transport.Send(ctx, Message{FromAddress: "a@mail.example", To: []string{"b@example.com"}, Subject: "s", TextBody: "t"})
	var transportErr *Error
	if !errors.As(err, &transportErr) || transportErr.Code != failureTransport || transportErr.Permanent {
		t.Fatalf("error = %v; want a retryable %q", err, failureTransport)
	}
}

func TestNewSelectsTheConfiguredTransport(t *testing.T) {
	if _, err := New(nil).Send(context.Background(), Message{}); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("nil config error = %v", err)
	}

	development := &config.Config{}
	if _, ok := New(development).(*Log); !ok {
		t.Fatalf("development default = %T; want *Log", New(development))
	}

	cloudflare := &config.Config{Mailbox: config.MailboxConfig{
		Provider: " Cloudflare ", CloudflareAccountID: "acct", CloudflareAPIToken: "token",
	}}
	if _, ok := New(cloudflare).(*Cloudflare); !ok {
		t.Fatalf("cloudflare provider = %T; want *Cloudflare", New(cloudflare))
	}

	unknown := &config.Config{Mailbox: config.MailboxConfig{Provider: "smtp"}}
	if _, err := New(unknown).Send(context.Background(), Message{}); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("unknown provider error = %v", err)
	}
}

func TestCloudflareSendsAttachmentsAsBase64(t *testing.T) {
	var body map[string]any
	transport := cloudflareAgainst(t, func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &body)
		_, _ = w.Write([]byte(`{"success":true,"errors":[],"result":{"message_id":"<a@mail.example>","delivered":[],"permanent_bounces":[],"queued":["bob@example.com"],"suppressed_recipients":[]}}`))
	})
	_, err := transport.Send(context.Background(), Message{
		FromAddress: "hello@mail.example", To: []string{"bob@example.com"}, Subject: "Hi", TextBody: "text",
		Attachments: []Attachment{{Filename: "a.pdf", ContentType: "application/pdf", Content: []byte("%PDF-1.4")}},
	})
	if err != nil {
		t.Fatalf("Send: %v", err)
	}
	attachments, _ := body["attachments"].([]any)
	if len(attachments) != 1 {
		t.Fatalf("attachments = %v", body["attachments"])
	}
	first, _ := attachments[0].(map[string]any)
	if first["content"] != "JVBERi0xLjQ=" || first["filename"] != "a.pdf" || first["type"] != "application/pdf" ||
		first["disposition"] != "attachment" {
		t.Fatalf("attachment = %v", first)
	}
}

func TestCloudflareUsesProviderMessageIDAndSendsReferences(t *testing.T) {
	var body map[string]any
	transport := cloudflareAgainst(t, func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &body)
		_, _ = w.Write([]byte(`{"success":true,"errors":[],"result":{"message_id":"<provider@cf.example>","delivered":["bob@example.com"]}}`))
	})

	result, err := transport.Send(context.Background(), Message{
		FromAddress: "hello@mail.example", To: []string{"bob@example.com"}, Subject: "Re: Hi", TextBody: "text",
		MessageID:  "0123456789abcdef0123456789abcdef@mail.example",
		InReplyTo:  "parent@example.com",
		References: []string{"root@example.com", "middle@example.com", "parent@example.com"},
		// A caller header never replaces the threading headers.
		Headers: map[string]string{"Message-ID": "<forged@evil.test>", "List-Unsubscribe": "<https://u.example>"},
	})
	if err != nil {
		t.Fatalf("Send: %v", err)
	}
	headers, _ := body["headers"].(map[string]any)
	if _, exists := headers["Message-ID"]; exists || result.RFCMessageID != "provider@cf.example" {
		t.Fatalf("unexpected wire Message-ID: header=%v result=%q", headers["Message-ID"], result.RFCMessageID)
	}
	if headers["In-Reply-To"] != "<parent@example.com>" {
		t.Fatalf("In-Reply-To = %v", headers["In-Reply-To"])
	}
	if headers["References"] != "<root@example.com> <middle@example.com> <parent@example.com>" {
		t.Fatalf("References = %v; want the whole chain, oldest first", headers["References"])
	}
	if headers["List-Unsubscribe"] != "<https://u.example>" {
		t.Fatalf("headers = %v; want caller headers kept", headers)
	}

	// Without an id or a reply, no threading header is sent.
	body = nil
	if _, err := transport.Send(context.Background(), Message{
		FromAddress: "hello@mail.example", To: []string{"bob@example.com"}, Subject: "Hi", TextBody: "text",
	}); err != nil {
		t.Fatalf("Send: %v", err)
	}
	if _, present := body["headers"]; present {
		t.Fatalf("headers = %v; want none", body["headers"])
	}
}

func TestCloudflareErrorRespondedOnlyWithHTTPStatus(t *testing.T) {
	respond := func(status int, body string) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(status)
			_, _ = w.Write([]byte(body))
		}
	}
	cases := []struct {
		name      string
		transport func(t *testing.T) *Cloudflare
		code      string
		responded bool
		permanent bool
	}{
		{"temporary HTTP status", func(t *testing.T) *Cloudflare {
			return cloudflareAgainst(t, respond(http.StatusServiceUnavailable, `{"success":false}`))
		}, "provider.http_503", true, false},
		{"permanent HTTP status", func(t *testing.T) *Cloudflare {
			return cloudflareAgainst(t, respond(http.StatusBadRequest, `{"success":false}`))
		}, "provider.http_400", true, true},
		{"every recipient bounced", func(t *testing.T) *Cloudflare {
			return cloudflareAgainst(t, respond(http.StatusOK, `{"success":true,"result":{"delivered":[],"permanent_bounces":["b@example.com"],"queued":[]}}`))
		}, failurePermanentBounce, true, true},
		{"every recipient suppressed", func(t *testing.T) *Cloudflare {
			return cloudflareAgainst(t, respond(http.StatusOK, `{"success":true,"result":{"delivered":[],"permanent_bounces":[],"queued":[],"suppressed_recipients":["b@example.com"]}}`))
		}, failureSuppressed, true, true},
		{"connection refused", func(t *testing.T) *Cloudflare {
			server := httptest.NewServer(http.NotFoundHandler())
			url := server.URL
			server.Close()
			return newCloudflare(config.MailboxConfig{
				CloudflareAccountID: "acct123",
				CloudflareAPIToken:  "token-value",
				RequestTimeout:      2 * time.Second,
			}, http.DefaultClient, url)
		}, failureTransport, false, false},
		{"oversized body", func(t *testing.T) *Cloudflare {
			return cloudflareAgainst(t, respond(http.StatusOK, strings.Repeat("x", maxProviderResponseBytes+1)))
		}, failureResponseTooLarge, false, false},
		{"invalid JSON on 200", func(t *testing.T) *Cloudflare {
			return cloudflareAgainst(t, respond(http.StatusOK, `not json`))
		}, failureInvalidResponse, false, false},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			_, err := test.transport(t).Send(context.Background(), Message{FromAddress: "a@mail.example", To: []string{"b@example.com"}, Subject: "s", TextBody: "t"})
			var transportErr *Error
			if !errors.As(err, &transportErr) {
				t.Fatalf("error = %v; want *Error", err)
			}
			if transportErr.Code != test.code || transportErr.Responded != test.responded || transportErr.Permanent != test.permanent {
				t.Fatalf("error = %+v; want code %q responded %v permanent %v", transportErr, test.code, test.responded, test.permanent)
			}
		})
	}
}

// TestCloudflareSendsBccAndInlineAttachments: blind copies travel in the request's bcc field, never
// in a header, and an inline image keeps its Content-ID.
func TestCloudflareSendsBccAndInlineAttachments(t *testing.T) {
	var body map[string]any
	transport := cloudflareAgainst(t, func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &body)
		_, _ = w.Write([]byte(`{"success":true,"errors":[],"result":{"message_id":"<a@mail.example>","delivered":[],"permanent_bounces":[],"queued":[],"suppressed_recipients":[]}}`))
	})
	_, err := transport.Send(context.Background(), Message{
		FromAddress: "hello@mail.example", To: []string{"bob@example.com"}, Bcc: []string{"carol@example.com"},
		Subject: "Hi", HTMLBody: `<img src="cid:logo@x">`,
		Headers: map[string]string{"Bcc": "leak@example.com"},
		Attachments: []Attachment{
			{Filename: "logo.png", ContentType: "image/png", Content: []byte("png"), ContentID: "logo@x", Inline: true},
			{Filename: "a.pdf", ContentType: "application/pdf", Content: []byte("pdf"), ContentID: "pdf@x"},
		},
	})
	if err != nil {
		t.Fatalf("Send: %v", err)
	}
	if bcc, _ := body["bcc"].([]any); len(bcc) != 1 || bcc[0] != "carol@example.com" {
		t.Fatalf("bcc = %v", body["bcc"])
	}
	if headers, _ := body["headers"].(map[string]any); headers != nil {
		for name := range headers {
			if strings.EqualFold(name, "bcc") {
				t.Fatalf("a Bcc header reached the provider: %v", headers)
			}
		}
	}
	attachments, _ := body["attachments"].([]any)
	if len(attachments) != 2 {
		t.Fatalf("attachments = %v", body["attachments"])
	}
	inline, _ := attachments[0].(map[string]any)
	if inline["disposition"] != "inline" || inline["contentId"] != "logo@x" {
		t.Fatalf("inline attachment = %v", inline)
	}
	plain, _ := attachments[1].(map[string]any)
	if plain["disposition"] != "attachment" || plain["contentId"] != nil {
		t.Fatalf("a regular attachment with a Content-ID stays an attachment = %v", plain)
	}
}

func TestCloudflareOmitsBccWhenThereIsNone(t *testing.T) {
	var body map[string]any
	transport := cloudflareAgainst(t, func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &body)
		_, _ = w.Write([]byte(`{"success":true,"errors":[],"result":{"message_id":"<a@mail.example>","delivered":[],"permanent_bounces":[],"queued":[],"suppressed_recipients":[]}}`))
	})
	if _, err := transport.Send(context.Background(), Message{FromAddress: "hello@mail.example", To: []string{"bob@example.com"}, Subject: "Hi", TextBody: "t"}); err != nil {
		t.Fatal(err)
	}
	if _, ok := body["bcc"]; ok {
		t.Fatalf("bcc = %v", body["bcc"])
	}
}
