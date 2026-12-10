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

// SESEmailIdentity is the non-secret projection of an Amazon SESv2 GetEmailIdentity answer for an
// email address or domain identity. DKIM tokens are public DNS data (the CNAME selectors SES asks
// the domain to publish), not credentials.
type SESEmailIdentity struct {
	Identity                 string
	IdentityType             string
	VerifiedForSendingStatus bool
	VerificationStatus       string
	DKIMSigningEnabled       bool
	DKIMStatus               string
	DKIMSigningOrigin        string
	DKIMTokens               []string
	MailFromDomain           string
	MailFromDomainStatus     string
	MailFromBehaviorOnMX     string
}

// SESIdentityReader reads one SES identity (an email address or a domain) in the configured
// region. A missing identity is ErrSESIdentityNotFound; missing credentials are ErrNotConfigured.
type SESIdentityReader interface {
	GetEmailIdentity(ctx context.Context, identity string) (SESEmailIdentity, error)
}

// NewSESIdentityReader builds an SESv2 identity reader from mailbox configuration, signing with
// the same credentials and endpoint as the SES transport. Without a region and credentials the
// reader fails closed with ErrNotConfigured.
func NewSESIdentityReader(cfg config.MailboxConfig) SESIdentityReader {
	return newSESIdentityReader(cfg, nil)
}

func newSESIdentityReader(cfg config.MailboxConfig, client httpDoer) SESIdentityReader {
	region := strings.ToLower(strings.TrimSpace(cfg.SESRegion))
	accessKeyID := strings.TrimSpace(cfg.SESAccessKeyID)
	secretAccessKey := strings.TrimSpace(cfg.SESSecretAccessKey)
	if region == "" || accessKeyID == "" || secretAccessKey == "" {
		return unconfiguredSESIdentityReader{}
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
	return &sesIdentityHTTPReader{
		endpoint: baseEndpoint + "/v2/email/identities/",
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

type unconfiguredSESIdentityReader struct{}

func (unconfiguredSESIdentityReader) GetEmailIdentity(context.Context, string) (SESEmailIdentity, error) {
	return SESEmailIdentity{}, ErrNotConfigured
}

type sesIdentityHTTPReader struct {
	endpoint    string
	region      string
	credentials aws.Credentials
	timeout     time.Duration
	client      httpDoer
	signer      *v4.Signer
	now         func() time.Time
}

type sesGetEmailIdentityResponse struct {
	IdentityType             string `json:"IdentityType"`
	VerifiedForSendingStatus bool   `json:"VerifiedForSendingStatus"`
	VerificationStatus       string `json:"VerificationStatus"`
	DkimAttributes           *struct {
		SigningEnabled          bool     `json:"SigningEnabled"`
		Status                  string   `json:"Status"`
		SigningAttributesOrigin string   `json:"SigningAttributesOrigin"`
		Tokens                  []string `json:"Tokens"`
	} `json:"DkimAttributes"`
	MailFromAttributes *struct {
		MailFromDomain       string `json:"MailFromDomain"`
		MailFromDomainStatus string `json:"MailFromDomainStatus"`
		BehaviorOnMxFailure  string `json:"BehaviorOnMxFailure"`
	} `json:"MailFromAttributes"`
}

// maxSESDKIMTokens bounds the DKIM selectors kept from one answer; Easy DKIM issues three.
const maxSESDKIMTokens = 5

// GetEmailIdentity calls SESv2 GET /v2/email/identities/{EmailIdentity}.
func (r *sesIdentityHTTPReader) GetEmailIdentity(ctx context.Context, identity string) (SESEmailIdentity, error) {
	identity = strings.TrimSpace(identity)
	if identity == "" {
		return SESEmailIdentity{}, ErrSESIdentityNotFound
	}
	reqCtx, cancel := context.WithTimeout(ctx, r.timeout)
	defer cancel()

	// The strict escaping (for example "@" as %40) survives as the URL's RawPath, which is what
	// the AWS SDK sends and signs.
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, r.endpoint+sesEscapePathSegment(identity), nil)
	if err != nil {
		return SESEmailIdentity{}, fmt.Errorf("build ses identity request: %w", err)
	}
	sum := sha256.Sum256(nil)
	payloadHash := hex.EncodeToString(sum[:])
	req.Header.Set("X-Amz-Content-Sha256", payloadHash)

	signingTime := time.Now().UTC()
	if r.now != nil {
		signingTime = r.now().UTC()
	}
	if signHTTPErr := r.signer.SignHTTP(reqCtx, r.credentials, req, payloadHash, "ses", r.region, signingTime); signHTTPErr != nil {
		return SESEmailIdentity{}, fmt.Errorf("sign ses identity request: %w", signHTTPErr)
	}

	resp, err := r.client.Do(req)
	if err != nil {
		return SESEmailIdentity{}, &Error{Code: failureTransport}
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxProviderResponseBytes+1))
	if err != nil {
		return SESEmailIdentity{}, &Error{Code: failureTransport}
	}
	if len(raw) > maxProviderResponseBytes {
		return SESEmailIdentity{}, &Error{Code: failureResponseTooLarge}
	}
	if resp.StatusCode == http.StatusNotFound {
		return SESEmailIdentity{}, ErrSESIdentityNotFound
	}
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return SESEmailIdentity{}, mapSESHTTPError(resp.StatusCode, resp.Header.Get("X-Amzn-Errortype"), raw)
	}

	var parsed sesGetEmailIdentityResponse
	if err := json.Unmarshal(raw, &parsed); err != nil || strings.TrimSpace(parsed.IdentityType) == "" {
		return SESEmailIdentity{}, &Error{Code: failureInvalidResponse}
	}
	out := SESEmailIdentity{
		Identity:                 identity,
		IdentityType:             parsed.IdentityType,
		VerifiedForSendingStatus: parsed.VerifiedForSendingStatus,
		VerificationStatus:       parsed.VerificationStatus,
	}
	if dkim := parsed.DkimAttributes; dkim != nil {
		out.DKIMSigningEnabled = dkim.SigningEnabled
		out.DKIMStatus = dkim.Status
		out.DKIMSigningOrigin = dkim.SigningAttributesOrigin
		for _, token := range dkim.Tokens {
			if len(out.DKIMTokens) == maxSESDKIMTokens {
				break
			}
			if token = strings.TrimSpace(token); token != "" {
				out.DKIMTokens = append(out.DKIMTokens, token)
			}
		}
	}
	if mailFrom := parsed.MailFromAttributes; mailFrom != nil {
		out.MailFromDomain = strings.TrimSpace(mailFrom.MailFromDomain)
		out.MailFromDomainStatus = mailFrom.MailFromDomainStatus
		out.MailFromBehaviorOnMX = mailFrom.BehaviorOnMxFailure
	}
	return out, nil
}

// sesEscapePathSegment percent-encodes everything except RFC 3986 unreserved characters, as the
// AWS SDK does for REST path labels.
func sesEscapePathSegment(value string) string {
	var b strings.Builder
	b.Grow(len(value) + 8)
	for i := 0; i < len(value); i++ {
		c := value[i]
		if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
			c == '-' || c == '_' || c == '.' || c == '~' {
			b.WriteByte(c)
			continue
		}
		fmt.Fprintf(&b, "%%%02X", c)
	}
	return b.String()
}
