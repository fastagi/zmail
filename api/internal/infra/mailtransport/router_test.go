package mailtransport

import (
	"context"
	"errors"
	"net/http"
	"testing"

	"github.com/fastagi/zmail/api/internal/infra/config"
)

type stubTransport struct {
	provider string
	result   Result
	err      error
	calls    int
}

func (s *stubTransport) Send(_ context.Context, _ Message) (Result, error) {
	s.calls++
	res := s.result
	if res.Provider == "" && s.err == nil {
		res.Provider = s.provider
	}
	return res, s.err
}

func TestRouteSendFailoverTable(t *testing.T) {
	msg := Message{FromAddress: "a@example.com", To: []string{"b@example.com"}, Subject: "hi", TextBody: "body"}

	cases := []struct {
		name           string
		policy         string
		primaryErr     error
		sesPresent     bool
		sesErr         error
		wantPrimary    int
		wantSES        int
		wantProvider   string
		wantErr        bool
		wantErrCode    string
		wantErrIs      error
	}{
		{
			name:         "default empty policy uses primary only on success",
			policy:       "",
			sesPresent:   true,
			wantPrimary:  1,
			wantSES:      0,
			wantProvider: config.MailboxProviderCloudflare,
		},
		{
			name:        "cloudflare policy never fails over on 429",
			policy:      PolicyCloudflare,
			primaryErr:  &Error{Code: "provider.http_429", Responded: true, StatusCode: http.StatusTooManyRequests, RateLimited: true},
			sesPresent:  true,
			wantPrimary: 1,
			wantSES:     0,
			wantErr:     true,
			wantErrCode: "provider.http_429",
		},
		{
			name:        "cloudflare policy never fails over on 500",
			policy:      PolicyCloudflare,
			primaryErr:  &Error{Code: "provider.http_500", Responded: true, StatusCode: http.StatusInternalServerError},
			sesPresent:  true,
			wantPrimary: 1,
			wantSES:     0,
			wantErr:     true,
			wantErrCode: "provider.http_500",
		},
		{
			name:         "ses policy sends directly via SES without calling primary",
			policy:       PolicySES,
			sesPresent:   true,
			wantPrimary:  0,
			wantSES:      1,
			wantProvider: config.MailboxProviderSES,
		},
		{
			name:        "ses policy fails closed when SES is unconfigured",
			policy:      PolicySES,
			sesPresent:  false,
			wantPrimary: 0,
			wantSES:     0,
			wantErr:     true,
			wantErrIs:   ErrNotConfigured,
		},
		{
			name:         "cloudflare_then_ses succeeds on primary without calling SES",
			policy:       PolicyCloudflareThenSES,
			sesPresent:   true,
			wantPrimary:  1,
			wantSES:      0,
			wantProvider: config.MailboxProviderCloudflare,
		},
		{
			name:         "cloudflare_then_ses fails over on 429 Too Many Requests",
			policy:       PolicyCloudflareThenSES,
			primaryErr:   &Error{Code: "provider.http_429", Responded: true, StatusCode: http.StatusTooManyRequests, RateLimited: true},
			sesPresent:   true,
			wantPrimary:  1,
			wantSES:      1,
			wantProvider: config.MailboxProviderSES,
		},
		{
			name:         "cloudflare_then_ses fails over on explicit quota error",
			policy:       PolicyCloudflareThenSES,
			primaryErr:   &Error{Code: "daily_quota_exceeded", Responded: true, StatusCode: http.StatusForbidden, RateLimited: true},
			sesPresent:   true,
			wantPrimary:  1,
			wantSES:      1,
			wantProvider: config.MailboxProviderSES,
		},
		{
			name:         "cloudflare_then_ses fails over on 500 Internal Server Error",
			policy:       PolicyCloudflareThenSES,
			primaryErr:   &Error{Code: "provider.http_500", Responded: true, StatusCode: http.StatusInternalServerError},
			sesPresent:   true,
			wantPrimary:  1,
			wantSES:      1,
			wantProvider: config.MailboxProviderSES,
		},
		{
			name:         "cloudflare_then_ses fails over on 502 Bad Gateway",
			policy:       PolicyCloudflareThenSES,
			primaryErr:   &Error{Code: "provider.http_502", Responded: true, StatusCode: http.StatusBadGateway},
			sesPresent:   true,
			wantPrimary:  1,
			wantSES:      1,
			wantProvider: config.MailboxProviderSES,
		},
		{
			name:         "cloudflare_then_ses fails over on 503 Service Unavailable",
			policy:       PolicyCloudflareThenSES,
			primaryErr:   &Error{Code: "provider.http_503", Responded: true, StatusCode: http.StatusServiceUnavailable},
			sesPresent:   true,
			wantPrimary:  1,
			wantSES:      1,
			wantProvider: config.MailboxProviderSES,
		},
		{
			name:        "cloudflare_then_ses NEVER fails over on 400 content rejection",
			policy:      PolicyCloudflareThenSES,
			primaryErr:  &Error{Code: "provider.http_400", Permanent: true, Responded: true, StatusCode: http.StatusBadRequest},
			sesPresent:  true,
			wantPrimary: 1,
			wantSES:     0,
			wantErr:     true,
			wantErrCode: "provider.http_400",
		},
		{
			name:        "cloudflare_then_ses NEVER fails over on 401 unauthorized",
			policy:      PolicyCloudflareThenSES,
			primaryErr:  &Error{Code: "provider.http_401", Permanent: true, Responded: true, StatusCode: http.StatusUnauthorized},
			sesPresent:  true,
			wantPrimary: 1,
			wantSES:     0,
			wantErr:     true,
			wantErrCode: "provider.http_401",
		},
		{
			name:        "cloudflare_then_ses NEVER fails over on 403 non-quota rejection",
			policy:      PolicyCloudflareThenSES,
			primaryErr:  &Error{Code: "provider.http_403", Permanent: true, Responded: true, StatusCode: http.StatusForbidden},
			sesPresent:  true,
			wantPrimary: 1,
			wantSES:     0,
			wantErr:     true,
			wantErrCode: "provider.http_403",
		},
		{
			name:        "cloudflare_then_ses NEVER fails over on 422 content rejection",
			policy:      PolicyCloudflareThenSES,
			primaryErr:  &Error{Code: "provider.http_422", Permanent: true, Responded: true, StatusCode: http.StatusUnprocessableEntity},
			sesPresent:  true,
			wantPrimary: 1,
			wantSES:     0,
			wantErr:     true,
			wantErrCode: "provider.http_422",
		},
		{
			name:        "cloudflare_then_ses NEVER fails over on permanent bounce",
			policy:      PolicyCloudflareThenSES,
			primaryErr:  &Error{Code: failurePermanentBounce, Permanent: true, Responded: true, StatusCode: http.StatusOK},
			sesPresent:  true,
			wantPrimary: 1,
			wantSES:     0,
			wantErr:     true,
			wantErrCode: failurePermanentBounce,
		},
		{
			name:        "cloudflare_then_ses NEVER fails over on provider suppression",
			policy:      PolicyCloudflareThenSES,
			primaryErr:  &Error{Code: failureSuppressed, Permanent: true, Responded: true, StatusCode: http.StatusOK},
			sesPresent:  true,
			wantPrimary: 1,
			wantSES:     0,
			wantErr:     true,
			wantErrCode: failureSuppressed,
		},
		{
			name:        "cloudflare_then_ses NEVER fails over on unknown-outcome network failure",
			policy:      PolicyCloudflareThenSES,
			primaryErr:  &Error{Code: failureTransport, Permanent: false, Responded: false},
			sesPresent:  true,
			wantPrimary: 1,
			wantSES:     0,
			wantErr:     true,
			wantErrCode: failureTransport,
		},
		{
			name:        "cloudflare_then_ses returns primary error when SES is unconfigured",
			policy:      PolicyCloudflareThenSES,
			primaryErr:  &Error{Code: "provider.http_429", Responded: true, StatusCode: http.StatusTooManyRequests, RateLimited: true},
			sesPresent:  false,
			wantPrimary: 1,
			wantSES:     0,
			wantErr:     true,
			wantErrCode: "provider.http_429",
		},
		{
			name:        "cloudflare_then_ses surfaces SES error when failover also fails",
			policy:      PolicyCloudflareThenSES,
			primaryErr:  &Error{Code: "provider.http_503", Responded: true, StatusCode: http.StatusServiceUnavailable},
			sesPresent:  true,
			sesErr:      &Error{Code: "ses.message_rejected", Permanent: true, Responded: true, StatusCode: http.StatusBadRequest},
			wantPrimary: 1,
			wantSES:     1,
			wantErr:     true,
			wantErrCode: "ses.message_rejected",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			primary := &stubTransport{
				provider: config.MailboxProviderCloudflare,
				result:   Result{MessageID: "cf-1"},
				err:      tc.primaryErr,
			}
			var ses Transport
			sesStub := &stubTransport{
				provider: config.MailboxProviderSES,
				result:   Result{MessageID: "ses-1"},
				err:      tc.sesErr,
			}
			if tc.sesPresent {
				ses = sesStub
			}

			res, err := RouteSend(context.Background(), tc.policy, primary, ses, msg)
			if primary.calls != tc.wantPrimary {
				t.Errorf("primary calls = %d; want %d", primary.calls, tc.wantPrimary)
			}
			if sesStub.calls != tc.wantSES {
				t.Errorf("ses calls = %d; want %d", sesStub.calls, tc.wantSES)
			}
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got nil (res=%+v)", res)
				}
				if tc.wantErrIs != nil && !errors.Is(err, tc.wantErrIs) {
					t.Fatalf("err = %v; want %v", err, tc.wantErrIs)
				}
				if tc.wantErrCode != "" {
					var te *Error
					if !errors.As(err, &te) || te.Code != tc.wantErrCode {
						t.Fatalf("err = %v; want code %q", err, tc.wantErrCode)
					}
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if res.Provider != tc.wantProvider {
				t.Errorf("Provider = %q; want %q", res.Provider, tc.wantProvider)
			}
		})
	}
}
