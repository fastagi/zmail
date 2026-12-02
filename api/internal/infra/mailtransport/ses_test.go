package mailtransport

import (
	"context"
	"encoding/base64"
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

type fakeSESClient struct {
	inputs []SESRawEmailInput
	out    SESRawEmailOutput
	err    error
}

func (f *fakeSESClient) SendRawEmail(_ context.Context, input SESRawEmailInput) (SESRawEmailOutput, error) {
	f.inputs = append(f.inputs, input)
	return f.out, f.err
}

func TestSESSendWithFakeClientPreservesMIMEThreadingAttachmentsAndConfigSet(t *testing.T) {
	fake := &fakeSESClient{out: SESRawEmailOutput{MessageID: "0100018f-abc-123"}}
	ses := NewSESWithClient(fake, "zmail-prod-events")
	ses.now = func() time.Time { return time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC) }

	res, err := ses.Send(context.Background(), Message{
		FromAddress: "sender@example.com",
		FromName:    "Zmail Sender",
		To:          []string{"alice@example.com"},
		Cc:          []string{"bob@example.com"},
		Bcc:         []string{"secret@example.com"},
		Subject:     "Re: Quarterly update",
		TextBody:    "Plain body",
		HTMLBody:    "<p>HTML body <img src=\"cid:logo1\"></p>",
		MessageID:   "msg-42@example.com",
		InReplyTo:   "msg-41@example.com",
		References:  []string{"msg-40@example.com", "msg-41@example.com"},
		Headers: map[string]string{
			"List-Unsubscribe": "<https://app.example.com/unsub/1>",
			"Bcc":              "spoofed@example.com",
		},
		Attachments: []Attachment{
			{Filename: "logo.png", ContentType: "image/png", Content: []byte("PNGDATA"), ContentID: "logo1", Inline: true},
			{Filename: "report.pdf", ContentType: "application/pdf", Content: []byte("PDFDATA")},
		},
	})
	if err != nil {
		t.Fatalf("SES.Send returned error: %v", err)
	}
	if res.Provider != config.MailboxProviderSES {
		t.Fatalf("Provider = %q; want %q", res.Provider, config.MailboxProviderSES)
	}
	if res.MessageID != "0100018f-abc-123" {
		t.Fatalf("MessageID = %q; want 0100018f-abc-123", res.MessageID)
	}
	if res.RFCMessageID != "msg-42@example.com" {
		t.Fatalf("RFCMessageID = %q; want msg-42@example.com", res.RFCMessageID)
	}
	if len(res.Queued) != 3 {
		t.Fatalf("Queued = %v; want 3 recipients", res.Queued)
	}
	if len(fake.inputs) != 1 {
		t.Fatalf("client calls = %d; want 1", len(fake.inputs))
	}
	in := fake.inputs[0]
	if in.ConfigurationSet != "zmail-prod-events" {
		t.Fatalf("ConfigurationSet = %q; want zmail-prod-events", in.ConfigurationSet)
	}
	if len(in.Bcc) != 1 || in.Bcc[0] != "secret@example.com" {
		t.Fatalf("Bcc = %v; want [secret@example.com]", in.Bcc)
	}
	raw := string(in.RawMIME)
	for _, want := range []string{
		"Message-ID: <msg-42@example.com>",
		"In-Reply-To: <msg-41@example.com>",
		"References: <msg-40@example.com> <msg-41@example.com>",
		"List-Unsubscribe: <https://app.example.com/unsub/1>",
		"Content-Id: <logo1>",
		"report.pdf",
	} {
		if !strings.Contains(raw, want) {
			t.Errorf("raw MIME missing %q\n%s", want, raw)
		}
	}
	if strings.Contains(raw, "secret@example.com") || strings.Contains(raw, "spoofed@example.com") {
		t.Fatalf("Bcc leaked into raw MIME headers:\n%s", raw)
	}
}

func TestSESHTTPClientSignsSigV4AndMapsResponses(t *testing.T) {
	var gotPath, gotAuth, gotDate, gotSHA, gotSessionToken string
	var gotReq sesSendEmailRequest
	var status int
	var errTypeHeader string
	var respBody string

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAuth = r.Header.Get("Authorization")
		gotDate = r.Header.Get("X-Amz-Date")
		gotSHA = r.Header.Get("X-Amz-Content-Sha256")
		gotSessionToken = r.Header.Get("X-Amz-Security-Token")
		body, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(body, &gotReq)
		if errTypeHeader != "" {
			w.Header().Set("X-Amzn-Errortype", errTypeHeader)
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(respBody))
	}))
	defer server.Close()

	cfg := config.MailboxConfig{
		SESRegion:           "us-east-1",
		SESAccessKeyID:      "AKIAEXAMPLE123456",
		SESSecretAccessKey:  "secret-example-key-value",
		SESSessionToken:     "session-token-example",
		SESConfigurationSet: "tracking-set",
		SESEndpoint:         server.URL,
		RequestTimeout:      5 * time.Second,
	}
	ses := NewSES(cfg)

	t.Run("200 success signs SigV4 and sends raw base64 MIME", func(t *testing.T) {
		status, errTypeHeader, respBody = http.StatusOK, "", `{"MessageId":"ses-msg-999"}`
		res, err := ses.Send(context.Background(), Message{
			FromAddress: "no-reply@example.com",
			To:          []string{"user@example.com"},
			Subject:     "Hello SES",
			TextBody:    "Hi there",
		})
		if err != nil {
			t.Fatalf("Send error: %v", err)
		}
		if gotPath != "/v2/email/outbound-emails" {
			t.Fatalf("path = %q; want /v2/email/outbound-emails", gotPath)
		}
		if !strings.HasPrefix(gotAuth, "AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE123456/") ||
			!strings.Contains(gotAuth, "/us-east-1/ses/aws4_request") {
			t.Fatalf("Authorization header invalid: %q", gotAuth)
		}
		if gotDate == "" || gotSHA == "" || gotSessionToken != "session-token-example" {
			t.Fatalf("missing AWS headers: date=%q sha=%q token=%q", gotDate, gotSHA, gotSessionToken)
		}
		if gotReq.ConfigurationSetName != "tracking-set" || gotReq.Content.Raw == nil {
			t.Fatalf("unexpected SES request: %+v", gotReq)
		}
		decoded, err := base64.StdEncoding.DecodeString(gotReq.Content.Raw.Data)
		if err != nil || !strings.Contains(string(decoded), "Hello SES") {
			t.Fatalf("decoded MIME invalid: err=%v mime=%q", err, string(decoded))
		}
		if res.Provider != config.MailboxProviderSES || res.MessageID != "ses-msg-999" {
			t.Fatalf("unexpected result: %+v", res)
		}
	})

	t.Run("429 TooManyRequestsException is rate-limited and non-permanent", func(t *testing.T) {
		status, errTypeHeader, respBody = http.StatusTooManyRequests, "TooManyRequestsException:", `{"message":"Maximum sending rate exceeded"}`
		_, err := ses.Send(context.Background(), Message{FromAddress: "a@b.com", To: []string{"c@d.com"}, TextBody: "hi"})
		var te *Error
		if !errors.As(err, &te) {
			t.Fatalf("err = %v; want *Error", err)
		}
		if te.Code != "ses.too_many_requests_exception" || te.Permanent || !te.Responded || !te.RateLimited || te.StatusCode != 429 {
			t.Fatalf("unexpected error: %+v", te)
		}
	})

	t.Run("400 MessageRejected is permanent and not rate-limited", func(t *testing.T) {
		status, errTypeHeader, respBody = http.StatusBadRequest, "MessageRejected", `{"message":"Email address is not verified"}`
		_, err := ses.Send(context.Background(), Message{FromAddress: "a@b.com", To: []string{"c@d.com"}, TextBody: "hi"})
		var te *Error
		if !errors.As(err, &te) {
			t.Fatalf("err = %v; want *Error", err)
		}
		if te.Code != "ses.message_rejected" || !te.Permanent || !te.Responded || te.RateLimited || te.StatusCode != 400 {
			t.Fatalf("unexpected error: %+v", te)
		}
		if strings.Contains(te.Error(), "secret-example-key-value") || strings.Contains(te.Error(), "not verified") {
			t.Fatalf("error leaked raw text or credentials: %q", te.Error())
		}
	})

	t.Run("500 internal error is temporary and responded", func(t *testing.T) {
		status, errTypeHeader, respBody = http.StatusInternalServerError, "", `{"message":"boom"}`
		_, err := ses.Send(context.Background(), Message{FromAddress: "a@b.com", To: []string{"c@d.com"}, TextBody: "hi"})
		var te *Error
		if !errors.As(err, &te) {
			t.Fatalf("err = %v; want *Error", err)
		}
		if te.Code != "provider.http_500" || te.Permanent || !te.Responded || te.StatusCode != 500 {
			t.Fatalf("unexpected error: %+v", te)
		}
	})

	t.Run("oversized response fails with transport.response_too_large", func(t *testing.T) {
		status, errTypeHeader, respBody = http.StatusOK, "", strings.Repeat("x", maxProviderResponseBytes+10)
		_, err := ses.Send(context.Background(), Message{FromAddress: "a@b.com", To: []string{"c@d.com"}, TextBody: "hi"})
		var te *Error
		if !errors.As(err, &te) || te.Code != failureResponseTooLarge || te.Responded {
			t.Fatalf("err = %+v; want response_too_large with Responded=false", err)
		}
	})
}

func TestSESUnconfiguredFailsClosed(t *testing.T) {
	var nilSES *SES
	if _, err := nilSES.Send(context.Background(), Message{}); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("nil SES = %v; want ErrNotConfigured", err)
	}
	emptySES := NewSES(config.MailboxConfig{})
	if _, err := emptySES.Send(context.Background(), Message{}); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("empty SES = %v; want ErrNotConfigured", err)
	}
	if got := NewSESFromConfig(&config.Config{}); got != nil {
		t.Fatalf("NewSESFromConfig(empty) = %v; want nil", got)
	}
}
