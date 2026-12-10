package mailtransport

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSESConnectionProbeSignsAndParses(t *testing.T) {
	var gotPath, gotAuth, gotMethod string
	status, body, errType := http.StatusOK, "", ""
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath, gotAuth, gotMethod = r.URL.EscapedPath(), r.Header.Get("Authorization"), r.Method
		if errType != "" {
			w.Header().Set("X-Amzn-Errortype", errType)
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	defer server.Close()
	probe := newSESConnectionProbe(SESConnectionCredentials{
		Region: "eu-west-1", AccessKeyID: "AKIAABCDEFGHIJKLMNOP", SecretAccessKey: strings.Repeat("s", 40), Timeout: 2 * time.Second,
	}, server.URL, nil)
	ctx := context.Background()

	body = `{"SendingEnabled":true,"ProductionAccessEnabled":false,"EnforcementStatus":"HEALTHY","SendQuota":{"Max24HourSend":200,"MaxSendRate":1,"SentLast24Hours":3}}`
	account, err := probe.GetAccount(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if gotMethod != http.MethodGet || gotPath != "/v2/email/account" {
		t.Fatalf("request = %s %s", gotMethod, gotPath)
	}
	if !strings.HasPrefix(gotAuth, "AWS4-HMAC-SHA256 Credential=AKIAABCDEFGHIJKLMNOP/") || !strings.Contains(gotAuth, "/eu-west-1/ses/aws4_request") {
		t.Fatalf("authorization = %q", gotAuth)
	}
	if !account.SendingEnabled || account.ProductionAccessEnabled || account.EnforcementStatus != "HEALTHY" ||
		account.Max24HourSend != 200 || account.MaxSendRate != 1 || account.SentLast24Hours != 3 {
		t.Fatalf("account = %+v", account)
	}

	body = `{"VerifiedForSendingStatus":true,"DkimAttributes":{"Status":"SUCCESS"}}`
	identity, err := probe.GetEmailIdentity(ctx, "mail.example.com")
	if err != nil || !identity.VerifiedForSending || identity.DKIMStatus != "SUCCESS" {
		t.Fatalf("identity = %+v, %v", identity, err)
	}
	if gotPath != "/v2/email/identities/mail.example.com" {
		t.Fatalf("path = %s", gotPath)
	}

	status, body = http.StatusNotFound, `{"message":"not found"}`
	if _, getEmailIdentityErr := probe.GetEmailIdentity(ctx, "missing.example.com"); !errors.Is(getEmailIdentityErr, ErrSESResourceNotFound) {
		t.Fatalf("missing identity: %v", getEmailIdentityErr)
	}
	if getConfigurationSetErr := probe.GetConfigurationSet(ctx, "tracking"); !errors.Is(getConfigurationSetErr, ErrSESResourceNotFound) {
		t.Fatalf("missing configuration set: %v", getConfigurationSetErr)
	}
	if gotPath != "/v2/email/configuration-sets/tracking" {
		t.Fatalf("path = %s", gotPath)
	}

	status, body, errType = http.StatusForbidden, `{}`, "UnrecognizedClientException"
	_, err = probe.GetAccount(ctx)
	if !IsSESCredentialRejection(err) {
		t.Fatalf("403 must be a credential rejection: %v", err)
	}

	status, errType = http.StatusServiceUnavailable, ""
	_, err = probe.GetAccount(ctx)
	if err == nil || IsSESCredentialRejection(err) {
		t.Fatalf("503 must not be a credential rejection: %v", err)
	}

	status, body = http.StatusOK, `not json`
	var transportErr *Error
	if _, err = probe.GetAccount(ctx); !errors.As(err, &transportErr) || transportErr.Code != failureInvalidResponse {
		t.Fatalf("invalid body: %v", err)
	}
}

func TestSESConnectionProbeFailsClosedWithoutCredentials(t *testing.T) {
	probe := NewSESConnectionProbe(SESConnectionCredentials{Region: "us-east-1"})
	if _, err := probe.GetAccount(context.Background()); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("err = %v", err)
	}
}

func TestSESConnectionProbeUnreachableIsNotARejection(t *testing.T) {
	probe := newSESConnectionProbe(SESConnectionCredentials{
		Region: "us-east-1", AccessKeyID: "AKIAABCDEFGHIJKLMNOP", SecretAccessKey: strings.Repeat("s", 40), Timeout: time.Second,
	}, "http://127.0.0.1:1", nil)
	_, err := probe.GetAccount(context.Background())
	var transportErr *Error
	if !errors.As(err, &transportErr) || transportErr.Code != failureTransport || IsSESCredentialRejection(err) {
		t.Fatalf("err = %v", err)
	}
}
