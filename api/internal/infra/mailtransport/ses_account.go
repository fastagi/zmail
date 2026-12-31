package mailtransport

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	v4 "github.com/aws/aws-sdk-go-v2/aws/signer/v4"

	"github.com/fastagi/zmail/api/internal/infra/config"
)

// SESSendQuota is the sending quota Amazon SES reports for the account in the configured region.
type SESSendQuota struct {
	Max24HourSend   float64
	MaxSendRate     float64
	SentLast24Hours float64
}

// SESAccountStatus is the non-secret projection of an SESv2 GetAccount answer. Contact details,
// suppression attributes, and other account details are deliberately dropped.
type SESAccountStatus struct {
	// ProductionAccessEnabled is false while the account is in the SES sandbox.
	ProductionAccessEnabled bool
	SendingEnabled          bool
	// EnforcementStatus is HEALTHY, PROBATION, or SHUTDOWN as reported by SES.
	EnforcementStatus string
	SendQuota         SESSendQuota
}

// SESAccountReader reads the SES account status without coupling callers to an SDK.
type SESAccountReader interface {
	GetAccount(ctx context.Context) (SESAccountStatus, error)
}

// SESAccount calls SESv2 GetAccount with the instance's SES credentials.
type SESAccount struct {
	endpoint    string
	region      string
	credentials aws.Credentials
	timeout     time.Duration
	client      httpDoer
	signer      *v4.Signer
	now         func() time.Time
}

var _ SESAccountReader = (*SESAccount)(nil)

// NewSESAccount builds an SES account reader from mailbox configuration. If SES credentials or
// region are missing, GetAccount fails closed with ErrNotConfigured and makes no network call.
func NewSESAccount(cfg config.MailboxConfig) *SESAccount {
	return newSESAccount(cfg, nil)
}

func newSESAccount(cfg config.MailboxConfig, client httpDoer) *SESAccount {
	region := strings.ToLower(strings.TrimSpace(cfg.SESRegion))
	accessKeyID := strings.TrimSpace(cfg.SESAccessKeyID)
	secretAccessKey := strings.TrimSpace(cfg.SESSecretAccessKey)
	if region == "" || accessKeyID == "" || secretAccessKey == "" {
		return &SESAccount{}
	}
	timeout := cfg.RequestTimeout
	if timeout <= 0 {
		timeout = config.DefaultMailboxRequestTimeout
	}
	if client == nil {
		client = &http.Client{Timeout: timeout}
	}
	baseEndpoint := strings.TrimRight(strings.TrimSpace(cfg.SESEndpoint), "/")
	if baseEndpoint == "" {
		baseEndpoint = fmt.Sprintf("https://email.%s.amazonaws.com", region)
	}
	return &SESAccount{
		endpoint: baseEndpoint + "/v2/email/account",
		region:   region,
		credentials: aws.Credentials{
			AccessKeyID:     accessKeyID,
			SecretAccessKey: secretAccessKey,
			SessionToken:    strings.TrimSpace(cfg.SESSessionToken),
		},
		timeout: timeout,
		client:  client,
		signer:  v4.NewSigner(),
		now:     time.Now,
	}
}

type sesGetAccountResponse struct {
	ProductionAccessEnabled bool   `json:"ProductionAccessEnabled"`
	SendingEnabled          bool   `json:"SendingEnabled"`
	EnforcementStatus       string `json:"EnforcementStatus"`
	SendQuota               *struct {
		Max24HourSend   float64 `json:"Max24HourSend"`
		MaxSendRate     float64 `json:"MaxSendRate"`
		SentLast24Hours float64 `json:"SentLast24Hours"`
	} `json:"SendQuota"`
}

// emptyPayloadSHA256 is the SHA-256 of an empty request body, as SigV4 signs a GET.
var emptyPayloadSHA256 = func() string {
	sum := sha256.Sum256(nil)
	return hex.EncodeToString(sum[:])
}()

// GetAccount calls GET /v2/email/account. Provider refusals map to *Error with Responded set and
// the same sanitized codes as sends (for example ses.access_denied_exception); transport failures
// and unreadable answers map to *Error without Responded.
func (a *SESAccount) GetAccount(ctx context.Context) (SESAccountStatus, error) {
	if a == nil || a.client == nil || a.signer == nil {
		return SESAccountStatus{}, ErrNotConfigured
	}
	reqCtx, cancel := context.WithTimeout(ctx, a.timeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, a.endpoint, nil)
	if err != nil {
		return SESAccountStatus{}, fmt.Errorf("build ses account request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Amz-Content-Sha256", emptyPayloadSHA256)

	signingTime := time.Now().UTC()
	if a.now != nil {
		signingTime = a.now().UTC()
	}
	if signHTTPErr := a.signer.SignHTTP(reqCtx, a.credentials, req, emptyPayloadSHA256, "ses", a.region, signingTime); signHTTPErr != nil {
		return SESAccountStatus{}, fmt.Errorf("sign ses account request: %w", signHTTPErr)
	}

	resp, err := a.client.Do(req)
	if err != nil {
		return SESAccountStatus{}, &Error{Code: failureTransport}
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxProviderResponseBytes+1))
	if err != nil {
		return SESAccountStatus{}, &Error{Code: failureTransport}
	}
	if len(raw) > maxProviderResponseBytes {
		return SESAccountStatus{}, &Error{Code: failureResponseTooLarge}
	}
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return SESAccountStatus{}, mapSESHTTPError(resp.StatusCode, resp.Header.Get("X-Amzn-Errortype"), raw)
	}

	var parsed sesGetAccountResponse
	if err := json.Unmarshal(raw, &parsed); err != nil || parsed.SendQuota == nil {
		return SESAccountStatus{}, &Error{Code: failureInvalidResponse}
	}
	return SESAccountStatus{
		ProductionAccessEnabled: parsed.ProductionAccessEnabled,
		SendingEnabled:          parsed.SendingEnabled,
		EnforcementStatus:       sanitizeEnforcementStatus(parsed.EnforcementStatus),
		SendQuota: SESSendQuota{
			Max24HourSend:   parsed.SendQuota.Max24HourSend,
			MaxSendRate:     parsed.SendQuota.MaxSendRate,
			SentLast24Hours: parsed.SendQuota.SentLast24Hours,
		},
	}, nil
}

// sanitizeEnforcementStatus keeps a short upper-case identifier and drops anything else.
func sanitizeEnforcementStatus(raw string) string {
	raw = strings.ToUpper(strings.TrimSpace(raw))
	if raw == "" || len(raw) > 32 {
		return ""
	}
	for _, r := range raw {
		if (r < 'A' || r > 'Z') && r != '_' {
			return ""
		}
	}
	return raw
}
