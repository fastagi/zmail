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

func sesIdentityTestConfig(endpoint string) config.MailboxConfig {
	return config.MailboxConfig{
		SESRegion:          "eu-west-1",
		SESAccessKeyID:     "AKIAEXAMPLE123456",
		SESSecretAccessKey: "secret-example-key-value",
		SESEndpoint:        endpoint,
		RequestTimeout:     5 * time.Second,
	}
}

func TestSESIdentityReaderReadsDomainIdentity(t *testing.T) {
	var gotMethod, gotRawPath, gotAuth string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotMethod = r.Method
		gotRawPath = r.URL.EscapedPath()
		gotAuth = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"IdentityType":"DOMAIN","VerifiedForSendingStatus":true,"VerificationStatus":"SUCCESS",
			"DkimAttributes":{"SigningEnabled":true,"Status":"SUCCESS","SigningAttributesOrigin":"AWS_SES",
				"Tokens":["tok1"," tok2 ","","tok3","tok4","tok5","tok6"]},
			"MailFromAttributes":{"MailFromDomain":"bounce.example.com","MailFromDomainStatus":"PENDING",
				"BehaviorOnMxFailure":"USE_DEFAULT_VALUE"},
			"Policies":{"p":"{}"},"Tags":[{"Key":"k","Value":"v"}]
		}`))
	}))
	defer server.Close()

	identity, err := NewSESIdentityReader(sesIdentityTestConfig(server.URL)).GetEmailIdentity(context.Background(), "example.com")
	if err != nil {
		t.Fatalf("GetEmailIdentity error = %v", err)
	}
	if gotMethod != http.MethodGet || gotRawPath != "/v2/email/identities/example.com" {
		t.Fatalf("request = %s %s", gotMethod, gotRawPath)
	}
	if !strings.HasPrefix(gotAuth, "AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE123456/") ||
		!strings.Contains(gotAuth, "/eu-west-1/ses/aws4_request") {
		t.Fatalf("Authorization = %q; want SigV4 for ses in eu-west-1", gotAuth)
	}
	if identity.IdentityType != "DOMAIN" || !identity.VerifiedForSendingStatus || identity.VerificationStatus != "SUCCESS" {
		t.Fatalf("identity = %+v", identity)
	}
	if !identity.DKIMSigningEnabled || identity.DKIMStatus != "SUCCESS" || identity.DKIMSigningOrigin != "AWS_SES" {
		t.Fatalf("dkim = %+v", identity)
	}
	if strings.Join(identity.DKIMTokens, ",") != "tok1,tok2,tok3,tok4,tok5" {
		t.Fatalf("DKIMTokens = %v; want five trimmed tokens", identity.DKIMTokens)
	}
	if identity.MailFromDomain != "bounce.example.com" || identity.MailFromDomainStatus != "PENDING" ||
		identity.MailFromBehaviorOnMX != "USE_DEFAULT_VALUE" {
		t.Fatalf("mail from = %+v", identity)
	}
}

func TestSESIdentityReaderEscapesEmailAddressLikeTheSDK(t *testing.T) {
	var gotRawPath string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotRawPath = r.URL.EscapedPath()
		_, _ = w.Write([]byte(`{"IdentityType":"EMAIL_ADDRESS","VerifiedForSendingStatus":false,"VerificationStatus":"PENDING"}`))
	}))
	defer server.Close()

	identity, err := NewSESIdentityReader(sesIdentityTestConfig(server.URL)).GetEmailIdentity(context.Background(), "no+reply@example.com")
	if err != nil {
		t.Fatalf("GetEmailIdentity error = %v", err)
	}
	if gotRawPath != "/v2/email/identities/no%2Breply%40example.com" {
		t.Fatalf("path = %q", gotRawPath)
	}
	if identity.IdentityType != "EMAIL_ADDRESS" || identity.VerifiedForSendingStatus || identity.DKIMStatus != "" {
		t.Fatalf("identity = %+v", identity)
	}
}

func TestSESIdentityReaderMapsErrors(t *testing.T) {
	var status int
	var body, errType string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if errType != "" {
			w.Header().Set("X-Amzn-Errortype", errType)
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	defer server.Close()
	reader := NewSESIdentityReader(sesIdentityTestConfig(server.URL))

	t.Run("404 is not found", func(t *testing.T) {
		status, body, errType = http.StatusNotFound, `{"message":"Email identity example.com does not exist."}`, "NotFoundException:"
		if _, err := reader.GetEmailIdentity(context.Background(), "example.com"); !errors.Is(err, ErrSESIdentityNotFound) {
			t.Fatalf("error = %v; want ErrSESIdentityNotFound", err)
		}
	})
	t.Run("403 maps to a responded provider code", func(t *testing.T) {
		status, body, errType = http.StatusForbidden, `{"__type":"AccessDeniedException","message":"denied"}`, ""
		_, err := reader.GetEmailIdentity(context.Background(), "example.com")
		var transportErr *Error
		if !errors.As(err, &transportErr) || !transportErr.Responded || transportErr.Code != "ses.access_denied_exception" ||
			transportErr.StatusCode != http.StatusForbidden {
			t.Fatalf("error = %#v", err)
		}
	})
	t.Run("unreadable success is an invalid response", func(t *testing.T) {
		status, body, errType = http.StatusOK, `not json`, ""
		_, err := reader.GetEmailIdentity(context.Background(), "example.com")
		var transportErr *Error
		if !errors.As(err, &transportErr) || transportErr.Responded || transportErr.Code != failureInvalidResponse {
			t.Fatalf("error = %#v", err)
		}
	})
}

func TestSESIdentityReaderUnreachableIsTransportFailure(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	endpoint := server.URL
	server.Close()
	_, err := NewSESIdentityReader(sesIdentityTestConfig(endpoint)).GetEmailIdentity(context.Background(), "example.com")
	var transportErr *Error
	if !errors.As(err, &transportErr) || transportErr.Code != failureTransport {
		t.Fatalf("error = %#v; want transport failure", err)
	}
}

func TestSESIdentityReaderWithoutCredentialsFailsClosed(t *testing.T) {
	_, err := NewSESIdentityReader(config.MailboxConfig{SESRegion: "us-east-1"}).GetEmailIdentity(context.Background(), "example.com")
	if !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("error = %v; want ErrNotConfigured", err)
	}
}
