package mailtransport

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/fastagi/zmail/api/internal/infra/config"
)

func TestSESAccountGetAccountSignsSigV4AndParses(t *testing.T) {
	var gotMethod, gotPath, gotAuth, gotDate, gotSHA, gotSessionToken string
	var status int
	var errTypeHeader, respBody string

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotMethod = r.Method
		gotPath = r.URL.Path
		gotAuth = r.Header.Get("Authorization")
		gotDate = r.Header.Get("X-Amz-Date")
		gotSHA = r.Header.Get("X-Amz-Content-Sha256")
		gotSessionToken = r.Header.Get("X-Amz-Security-Token")
		if errTypeHeader != "" {
			w.Header().Set("X-Amzn-Errortype", errTypeHeader)
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(respBody))
	}))
	defer server.Close()

	account := NewSESAccount(config.MailboxConfig{
		SESRegion:          "EU-West-1",
		SESAccessKeyID:     "AKIAEXAMPLE123456",
		SESSecretAccessKey: "secret-example-key-value",
		SESSessionToken:    "session-token-example",
		SESEndpoint:        server.URL + "/",
		RequestTimeout:     5 * time.Second,
	})

	t.Run("200 signs a GET and keeps only the non-secret summary", func(t *testing.T) {
		status, errTypeHeader = http.StatusOK, ""
		respBody = `{"DedicatedIpAutoWarmupEnabled":true,"EnforcementStatus":"HEALTHY",
			"ProductionAccessEnabled":false,"SendingEnabled":true,
			"SendQuota":{"Max24HourSend":200,"MaxSendRate":1,"SentLast24Hours":12},
			"Details":{"ContactLanguage":"EN","WebsiteURL":"https://example.com"}}`
		got, err := account.GetAccount(context.Background())
		if err != nil {
			t.Fatalf("GetAccount error: %v", err)
		}
		if gotMethod != http.MethodGet || gotPath != "/v2/email/account" {
			t.Fatalf("request = %s %s; want GET /v2/email/account", gotMethod, gotPath)
		}
		if !strings.HasPrefix(gotAuth, "AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE123456/") ||
			!strings.Contains(gotAuth, "/eu-west-1/ses/aws4_request") ||
			!strings.Contains(gotAuth, "SignedHeaders=") || !strings.Contains(gotAuth, "Signature=") {
			t.Fatalf("Authorization header invalid: %q", gotAuth)
		}
		if gotDate == "" || gotSHA != emptyPayloadSHA256 || gotSessionToken != "session-token-example" {
			t.Fatalf("missing AWS headers: date=%q sha=%q token=%q", gotDate, gotSHA, gotSessionToken)
		}
		want := SESAccountStatus{
			ProductionAccessEnabled: false,
			SendingEnabled:          true,
			EnforcementStatus:       "HEALTHY",
			SendQuota:               SESSendQuota{Max24HourSend: 200, MaxSendRate: 1, SentLast24Hours: 12},
		}
		if got != want {
			t.Fatalf("GetAccount = %+v; want %+v", got, want)
		}
	})

	t.Run("403 AccessDenied maps to a responded sanitized code", func(t *testing.T) {
		status, errTypeHeader, respBody = http.StatusForbidden, "AccessDeniedException:", `{"message":"User arn:aws:iam::1:user/x is not authorized"}`
		_, err := account.GetAccount(context.Background())
		var te *Error
		if !errors.As(err, &te) {
			t.Fatalf("err = %v; want *Error", err)
		}
		if te.Code != "ses.access_denied_exception" || !te.Responded || te.StatusCode != http.StatusForbidden {
			t.Fatalf("unexpected error: %+v", te)
		}
		if strings.Contains(te.Error(), "arn:aws") || strings.Contains(te.Error(), "secret-example-key-value") {
			t.Fatalf("error leaked raw text or credentials: %q", te.Error())
		}
	})

	t.Run("200 without a quota is an invalid response", func(t *testing.T) {
		status, errTypeHeader, respBody = http.StatusOK, "", `{"SendingEnabled":true}`
		_, err := account.GetAccount(context.Background())
		var te *Error
		if !errors.As(err, &te) || te.Code != failureInvalidResponse || te.Responded {
			t.Fatalf("err = %+v; want invalid_response with Responded=false", err)
		}
	})

	t.Run("unexpected enforcement status text is dropped", func(t *testing.T) {
		status, errTypeHeader = http.StatusOK, ""
		respBody = `{"EnforcementStatus":"<script>","SendQuota":{"Max24HourSend":1,"MaxSendRate":1,"SentLast24Hours":0}}`
		got, err := account.GetAccount(context.Background())
		if err != nil || got.EnforcementStatus != "" {
			t.Fatalf("GetAccount = %+v, %v; want empty enforcement status", got, err)
		}
	})
}

func TestSESAccountUnreachableIsNotResponded(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	endpoint := server.URL
	server.Close()
	account := NewSESAccount(config.MailboxConfig{
		SESRegion: "us-east-1", SESAccessKeyID: "AKIA", SESSecretAccessKey: "secret", SESEndpoint: endpoint,
	})
	_, err := account.GetAccount(context.Background())
	var te *Error
	if !errors.As(err, &te) || te.Code != failureTransport || te.Responded {
		t.Fatalf("err = %+v; want transport.unreachable with Responded=false", err)
	}
}

func TestSESAccountUnconfiguredFailsClosed(t *testing.T) {
	var nilAccount *SESAccount
	if _, err := nilAccount.GetAccount(context.Background()); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("nil GetAccount error = %v; want ErrNotConfigured", err)
	}
	account := NewSESAccount(config.MailboxConfig{SESRegion: "us-east-1", SESAccessKeyID: "AKIA"})
	if _, err := account.GetAccount(context.Background()); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("GetAccount error = %v; want ErrNotConfigured", err)
	}
}
