package mailtransport

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	v4 "github.com/aws/aws-sdk-go-v2/aws/signer/v4"

	"github.com/fastagi/zmail/api/internal/infra/config"
)

// ErrSESResourceNotFound reports that Amazon SES answered 404 for an identity or configuration set.
var ErrSESResourceNotFound = errors.New("ses resource not found")

// SESConnectionCredentials are the long-term credentials of an organization's own SES account.
type SESConnectionCredentials struct {
	Region          string
	AccessKeyID     string
	SecretAccessKey string
	// Timeout bounds each call; zero takes config.DefaultMailboxRequestTimeout.
	Timeout time.Duration
}

// SESAccountDetails is the non-secret projection of SESv2 GetAccount.
type SESAccountDetails struct {
	SendingEnabled          bool
	ProductionAccessEnabled bool
	EnforcementStatus       string
	Max24HourSend           float64
	MaxSendRate             float64
	SentLast24Hours         float64
}

// SESSendingIdentity is the non-secret projection of SESv2 GetEmailIdentity.
type SESSendingIdentity struct {
	VerifiedForSending bool
	DKIMStatus         string
}

// SESConnectionProbe reads an organization's SES account to verify its credentials and identities.
// It never writes to the account.
type SESConnectionProbe interface {
	GetAccount(ctx context.Context) (SESAccountDetails, error)
	GetEmailIdentity(ctx context.Context, identity string) (SESSendingIdentity, error)
	GetConfigurationSet(ctx context.Context, name string) error
}

// NewSESConnectionProbe builds a probe that signs SESv2 requests to the region's public endpoint.
// The endpoint is never configurable, so organization input cannot steer requests elsewhere.
func NewSESConnectionProbe(creds SESConnectionCredentials) SESConnectionProbe {
	return newSESConnectionProbe(creds, "", nil)
}

func newSESConnectionProbe(creds SESConnectionCredentials, endpoint string, client httpDoer) *sesConnectionProbe {
	region := strings.ToLower(strings.TrimSpace(creds.Region))
	timeout := creds.Timeout
	if timeout <= 0 {
		timeout = config.DefaultMailboxRequestTimeout
	}
	if client == nil {
		client = &http.Client{Timeout: timeout}
	}
	if endpoint == "" {
		endpoint = fmt.Sprintf("https://email.%s.amazonaws.com", region)
	}
	return &sesConnectionProbe{
		endpoint: strings.TrimRight(endpoint, "/"),
		region:   region,
		credentials: aws.Credentials{
			AccessKeyID:     strings.TrimSpace(creds.AccessKeyID),
			SecretAccessKey: strings.TrimSpace(creds.SecretAccessKey),
		},
		timeout: timeout,
		client:  client,
		signer:  v4.NewSigner(),
		now:     time.Now,
	}
}

type sesConnectionProbe struct {
	endpoint    string
	region      string
	credentials aws.Credentials
	timeout     time.Duration
	client      httpDoer
	signer      *v4.Signer
	now         func() time.Time
}

type sesAccountResponse struct {
	SendingEnabled          bool   `json:"SendingEnabled"`
	ProductionAccessEnabled bool   `json:"ProductionAccessEnabled"`
	EnforcementStatus       string `json:"EnforcementStatus"`
	SendQuota               struct {
		Max24HourSend   float64 `json:"Max24HourSend"`
		MaxSendRate     float64 `json:"MaxSendRate"`
		SentLast24Hours float64 `json:"SentLast24Hours"`
	} `json:"SendQuota"`
}

type sesEmailIdentityResponse struct {
	VerifiedForSendingStatus bool `json:"VerifiedForSendingStatus"`
	DkimAttributes           struct {
		Status string `json:"Status"`
	} `json:"DkimAttributes"`
}

func (p *sesConnectionProbe) GetAccount(ctx context.Context) (SESAccountDetails, error) {
	var parsed sesAccountResponse
	if err := p.get(ctx, "/v2/email/account", &parsed); err != nil {
		return SESAccountDetails{}, err
	}
	return SESAccountDetails{
		SendingEnabled:          parsed.SendingEnabled,
		ProductionAccessEnabled: parsed.ProductionAccessEnabled,
		EnforcementStatus:       sesProbeTruncate(parsed.EnforcementStatus, 32),
		Max24HourSend:           parsed.SendQuota.Max24HourSend,
		MaxSendRate:             parsed.SendQuota.MaxSendRate,
		SentLast24Hours:         parsed.SendQuota.SentLast24Hours,
	}, nil
}

func (p *sesConnectionProbe) GetEmailIdentity(ctx context.Context, identity string) (SESSendingIdentity, error) {
	var parsed sesEmailIdentityResponse
	if err := p.get(ctx, "/v2/email/identities/"+url.PathEscape(strings.TrimSpace(identity)), &parsed); err != nil {
		return SESSendingIdentity{}, err
	}
	return SESSendingIdentity{
		VerifiedForSending: parsed.VerifiedForSendingStatus,
		DKIMStatus:         sesProbeTruncate(parsed.DkimAttributes.Status, 32),
	}, nil
}

func (p *sesConnectionProbe) GetConfigurationSet(ctx context.Context, name string) error {
	var ignored json.RawMessage
	return p.get(ctx, "/v2/email/configuration-sets/"+url.PathEscape(strings.TrimSpace(name)), &ignored)
}

func (p *sesConnectionProbe) get(ctx context.Context, path string, out any) error {
	if p.region == "" || p.credentials.AccessKeyID == "" || p.credentials.SecretAccessKey == "" {
		return ErrNotConfigured
	}
	reqCtx, cancel := context.WithTimeout(ctx, p.timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, p.endpoint+path, nil)
	if err != nil {
		return fmt.Errorf("build ses request: %w", err)
	}
	sum := sha256.Sum256(nil)
	payloadHash := hex.EncodeToString(sum[:])
	req.Header.Set("X-Amz-Content-Sha256", payloadHash)
	if signHTTPErr := p.signer.SignHTTP(reqCtx, p.credentials, req, payloadHash, "ses", p.region, p.now().UTC()); signHTTPErr != nil {
		return fmt.Errorf("sign ses request: %w", signHTTPErr)
	}
	resp, err := p.client.Do(req)
	if err != nil {
		return &Error{Code: failureTransport}
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxProviderResponseBytes+1))
	if err != nil {
		return &Error{Code: failureTransport}
	}
	if len(raw) > maxProviderResponseBytes {
		return &Error{Code: failureResponseTooLarge}
	}
	if resp.StatusCode == http.StatusNotFound {
		return ErrSESResourceNotFound
	}
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return mapSESHTTPError(resp.StatusCode, resp.Header.Get("X-Amzn-Errortype"), raw)
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return &Error{Code: failureInvalidResponse}
	}
	return nil
}

// IsSESCredentialRejection reports whether err says AWS refused the credentials or their
// permissions, as opposed to being unreachable or throttling.
func IsSESCredentialRejection(err error) bool {
	var transportErr *Error
	if !errors.As(err, &transportErr) || transportErr == nil || !transportErr.Responded {
		return false
	}
	switch transportErr.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		return true
	}
	switch transportErr.Code {
	case "ses.unrecognized_client_exception", "ses.invalid_signature_exception",
		"ses.access_denied_exception", "ses.incomplete_signature", "ses.invalid_client_token_id",
		"ses.signature_does_not_match":
		return true
	}
	return false
}

func sesProbeTruncate(value string, limit int) string {
	value = strings.TrimSpace(value)
	if len(value) > limit {
		return value[:limit]
	}
	return value
}
