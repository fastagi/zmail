package mailtransport

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode"

	"github.com/aws/aws-sdk-go-v2/aws"
	v4 "github.com/aws/aws-sdk-go-v2/aws/signer/v4"

	"github.com/fastagi/zmail/api/internal/infra/config"
)

// SESRawEmailInput carries the envelope and raw RFC 5322 payload for an Amazon SESv2 SendEmail call.
type SESRawEmailInput struct {
	FromAddress      string
	To               []string
	Cc               []string
	Bcc              []string
	RawMIME          []byte
	ConfigurationSet string
}

// SESRawEmailOutput is the provider identifier returned by Amazon SESv2.
type SESRawEmailOutput struct {
	MessageID string
}

// SESClient sends a raw MIME email through Amazon SESv2.
type SESClient interface {
	SendRawEmail(ctx context.Context, input SESRawEmailInput) (SESRawEmailOutput, error)
}

// SES sends mail through the Amazon SESv2 REST API using raw MIME messages.
type SES struct {
	client           SESClient
	configurationSet string
	now              func() time.Time
}

var _ Transport = (*SES)(nil)

// NewSES builds an Amazon SESv2 transport from mailbox configuration. If SES credentials or
// region are missing, the returned transport fails closed with ErrNotConfigured.
func NewSES(cfg config.MailboxConfig) *SES {
	return newSES(cfg, nil)
}

func newSES(cfg config.MailboxConfig, client httpDoer) *SES {
	region := strings.ToLower(strings.TrimSpace(cfg.SESRegion))
	accessKeyID := strings.TrimSpace(cfg.SESAccessKeyID)
	secretAccessKey := strings.TrimSpace(cfg.SESSecretAccessKey)
	if region == "" || accessKeyID == "" || secretAccessKey == "" {
		return &SES{}
	}
	timeout := cfg.RequestTimeout
	if timeout <= 0 {
		timeout = config.DefaultMailboxRequestTimeout
	}
	if client == nil {
		// Every request carries its own deadline, which grows with the payload.
		client = &http.Client{}
	}
	baseEndpoint := strings.TrimRight(strings.TrimSpace(cfg.SESEndpoint), "/")
	if baseEndpoint == "" {
		baseEndpoint = fmt.Sprintf("https://email.%s.amazonaws.com", region)
	}
	httpClient := &sesHTTPClient{
		endpoint: baseEndpoint + "/v2/email/outbound-emails",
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
	return NewSESWithClient(httpClient, cfg.SESConfigurationSet)
}

// NewSESWithClient builds an Amazon SES transport backed by a custom SESClient (typically for tests).
func NewSESWithClient(client SESClient, configurationSet string) *SES {
	return &SES{
		client:           client,
		configurationSet: strings.TrimSpace(configurationSet),
		now:              time.Now,
	}
}

// Send builds a raw RFC 5322 message and submits it to Amazon SESv2.
func (s *SES) Send(ctx context.Context, mail Message) (Result, error) {
	if s == nil || s.client == nil {
		return Result{}, ErrNotConfigured
	}
	nowFn := s.now
	if nowFn == nil {
		nowFn = time.Now
	}

	rfcID := normalizeProviderMessageID(mail.MessageID)
	if rfcID == "" {
		var err error
		rfcID, err = generateFallbackMessageID(mail.FromAddress)
		if err != nil {
			return Result{}, fmt.Errorf("generate message id: %w", err)
		}
	}

	rawMIME, err := BuildMIMEMessage(mail, rfcID, nowFn().UTC())
	if err != nil {
		return Result{}, fmt.Errorf("build MIME message: %w", err)
	}
	if len(rawMIME) > SESMaxMessageBytes {
		return Result{}, tooLarge()
	}

	out, err := s.client.SendRawEmail(ctx, SESRawEmailInput{
		FromAddress:      mail.FromAddress,
		To:               mail.To,
		Cc:               mail.Cc,
		Bcc:              mail.Bcc,
		RawMIME:          rawMIME,
		ConfigurationSet: s.configurationSet,
	})
	if err != nil {
		return Result{}, err
	}

	allRecipients := make([]string, 0, len(mail.To)+len(mail.Cc)+len(mail.Bcc))
	allRecipients = append(allRecipients, mail.To...)
	allRecipients = append(allRecipients, mail.Cc...)
	allRecipients = append(allRecipients, mail.Bcc...)

	return Result{
		Provider:     config.MailboxProviderSES,
		MessageID:    normalizeProviderMessageID(out.MessageID),
		RFCMessageID: rfcID,
		Queued:       allRecipients,
	}, nil
}

type sesHTTPClient struct {
	endpoint    string
	region      string
	credentials aws.Credentials
	timeout     time.Duration
	client      httpDoer
	signer      *v4.Signer
	now         func() time.Time
}

type sesSendEmailRequest struct {
	FromEmailAddress     string          `json:"FromEmailAddress,omitempty"`
	Destination          *sesDestination `json:"Destination,omitempty"`
	Content              sesEmailContent `json:"Content"`
	ConfigurationSetName string          `json:"ConfigurationSetName,omitempty"`
}

type sesDestination struct {
	ToAddresses  []string `json:"ToAddresses,omitempty"`
	CcAddresses  []string `json:"CcAddresses,omitempty"`
	BccAddresses []string `json:"BccAddresses,omitempty"`
}

type sesEmailContent struct {
	Raw *sesRawMessage `json:"Raw,omitempty"`
}

type sesRawMessage struct {
	Data string `json:"Data"`
}

type sesSendEmailResponse struct {
	MessageID string `json:"MessageId"`
}

type sesErrorBody struct {
	Type    string `json:"__type"`
	Code    string `json:"code"`
	CodeCap string `json:"Code"`
}

func (c *sesHTTPClient) SendRawEmail(ctx context.Context, input SESRawEmailInput) (SESRawEmailOutput, error) {
	reqBody := sesSendEmailRequest{
		FromEmailAddress:     input.FromAddress,
		ConfigurationSetName: input.ConfigurationSet,
		Content:              sesEmailContent{Raw: &sesRawMessage{}},
	}
	if len(input.To) > 0 || len(input.Cc) > 0 || len(input.Bcc) > 0 {
		reqBody.Destination = &sesDestination{
			ToAddresses:  input.To,
			CcAddresses:  input.Cc,
			BccAddresses: input.Bcc,
		}
	}

	envelope, err := json.Marshal(reqBody)
	if err != nil {
		return SESRawEmailOutput{}, fmt.Errorf("encode ses request: %w", err)
	}
	payload, err := sesPayload(envelope, input.RawMIME)
	if err != nil {
		return SESRawEmailOutput{}, err
	}

	reqCtx, cancel := context.WithTimeout(ctx, payloadTimeout(c.timeout, len(payload)))
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, c.endpoint, bytes.NewReader(payload))
	if err != nil {
		return SESRawEmailOutput{}, fmt.Errorf("build ses request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")

	sum := sha256.Sum256(payload)
	payloadHash := hex.EncodeToString(sum[:])
	req.Header.Set("X-Amz-Content-Sha256", payloadHash)

	signingTime := time.Now().UTC()
	if c.now != nil {
		signingTime = c.now().UTC()
	}
	if signHTTPErr := c.signer.SignHTTP(reqCtx, c.credentials, req, payloadHash, "ses", c.region, signingTime); signHTTPErr != nil {
		return SESRawEmailOutput{}, fmt.Errorf("sign ses request: %w", signHTTPErr)
	}

	resp, err := c.client.Do(req)
	if err != nil {
		return SESRawEmailOutput{}, &Error{Code: failureTransport}
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxProviderResponseBytes+1))
	if err != nil {
		return SESRawEmailOutput{}, &Error{Code: failureTransport}
	}
	if len(raw) > maxProviderResponseBytes {
		return SESRawEmailOutput{}, &Error{Code: failureResponseTooLarge}
	}

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return SESRawEmailOutput{}, mapSESHTTPError(resp.StatusCode, resp.Header.Get("X-Amzn-Errortype"), raw)
	}

	var parsed sesSendEmailResponse
	if err := json.Unmarshal(raw, &parsed); err != nil || strings.TrimSpace(parsed.MessageID) == "" {
		return SESRawEmailOutput{}, &Error{Code: failureInvalidResponse}
	}
	return SESRawEmailOutput(parsed), nil
}

func mapSESHTTPError(statusCode int, errorTypeHeader string, rawBody []byte) *Error {
	rawType := extractSESErrorType(errorTypeHeader, rawBody)
	snake := camelToSnakeIdentifier(rawType)
	code := fmt.Sprintf("provider.http_%d", statusCode)
	if snake != "" {
		candidate := "ses." + snake
		if sanitized := sanitizeFailureCode(candidate); sanitized != "" {
			code = sanitized
		}
	}
	rateLimited := statusCode == http.StatusTooManyRequests || isSESRateLimitType(snake)
	permanent := statusCode >= 400 && statusCode < 500 &&
		statusCode != http.StatusTooManyRequests && statusCode != http.StatusRequestTimeout &&
		!rateLimited
	return &Error{
		Code:        code,
		Permanent:   permanent,
		Responded:   true,
		StatusCode:  statusCode,
		RateLimited: rateLimited,
	}
}

func extractSESErrorType(headerVal string, rawBody []byte) string {
	if cleaned := cleanSESErrorType(headerVal); cleaned != "" {
		return cleaned
	}
	var body sesErrorBody
	if err := json.Unmarshal(rawBody, &body); err != nil {
		return ""
	}
	for _, candidate := range []string{body.Type, body.Code, body.CodeCap} {
		if cleaned := cleanSESErrorType(candidate); cleaned != "" {
			return cleaned
		}
	}
	return ""
}

func cleanSESErrorType(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if idx := strings.IndexByte(raw, ':'); idx >= 0 {
		raw = raw[:idx]
	}
	if idx := strings.LastIndexByte(raw, '#'); idx >= 0 {
		raw = raw[idx+1:]
	}
	return strings.TrimSpace(raw)
}

func isSESRateLimitType(snake string) bool {
	switch snake {
	case "too_many_requests_exception", "throttling_exception", "throttling", "limit_exceeded_exception":
		return true
	default:
		return false
	}
}

func camelToSnakeIdentifier(input string) string {
	if input == "" {
		return ""
	}
	runes := []rune(input)
	var b strings.Builder
	b.Grow(len(runes) + 8)
	prevUnderscore := false
	for i, r := range runes {
		switch {
		case unicode.IsUpper(r):
			if i > 0 && !prevUnderscore {
				prev := runes[i-1]
				nextLower := i+1 < len(runes) && unicode.IsLower(runes[i+1])
				if unicode.IsLower(prev) || unicode.IsDigit(prev) || (unicode.IsUpper(prev) && nextLower) {
					b.WriteByte('_')
				}
			}
			b.WriteRune(unicode.ToLower(r))
			prevUnderscore = false
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
			prevUnderscore = false
		case r == '_' || r == '-' || r == '.':
			if !prevUnderscore && b.Len() > 0 {
				b.WriteByte('_')
				prevUnderscore = true
			}
		default:
			return ""
		}
	}
	return strings.Trim(b.String(), "_")
}

func generateFallbackMessageID(fromAddress string) (string, error) {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	domain := config.DefaultMailboxDomain
	if at := strings.LastIndexByte(fromAddress, '@'); at >= 0 && at+1 < len(fromAddress) {
		candidate := strings.ToLower(strings.TrimSpace(fromAddress[at+1:]))
		if candidate != "" && !strings.ContainsAny(candidate, " \t\r\n<>") {
			domain = candidate
		}
	}
	return hex.EncodeToString(raw[:]) + "@" + domain, nil
}

// sesEmptyRawData is how the request envelope encodes the raw message before it is filled in. A
// quote inside any JSON string is escaped, so this sequence appears exactly once.
const sesEmptyRawData = `"Data":""`

// sesPayload writes the base64 of the raw message straight into the request envelope. A large
// message is then held once as base64 instead of once as a string and again inside the JSON.
func sesPayload(envelope, rawMIME []byte) ([]byte, error) {
	at := bytes.Index(envelope, []byte(sesEmptyRawData))
	if at < 0 {
		return nil, fmt.Errorf("encode ses request: raw message field is missing")
	}
	split := at + len(sesEmptyRawData) - 1
	encodedLen := base64.StdEncoding.EncodedLen(len(rawMIME))
	payload := make([]byte, len(envelope)+encodedLen)
	copy(payload, envelope[:split])
	base64.StdEncoding.Encode(payload[split:split+encodedLen], rawMIME)
	copy(payload[split+encodedLen:], envelope[split:])
	return payload, nil
}
