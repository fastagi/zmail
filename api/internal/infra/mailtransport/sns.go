package mailtransport

import (
	"context"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	// MaxSNSNotificationBytes bounds one SNS HTTPS webhook request body.
	MaxSNSNotificationBytes = 256 * 1024

	maxSNSCertBytes     = 64 * 1024
	maxSNSCertCacheSize = 32
	snsHTTPTimeout      = 5 * time.Second
	// snsMaxMessageAge bounds how old an SNS envelope Timestamp may be before being rejected as a replay.
	snsMaxMessageAge = time.Hour
	// snsMaxFutureSkew bounds forward clock drift accepted on an SNS envelope Timestamp.
	snsMaxFutureSkew = 5 * time.Minute
)

var (
	// ErrSNSInvalidPayload indicates malformed JSON or missing/unsupported SNS/SES fields.
	ErrSNSInvalidPayload = errors.New("invalid SNS payload")
	// ErrSNSInvalidSignature indicates missing, untrusted, expired, or invalid cryptographic proof.
	ErrSNSInvalidSignature = errors.New("invalid SNS signature")
	// ErrSNSTopicMismatch indicates the SNS message TopicArn does not match the configured allowlist.
	ErrSNSTopicMismatch = errors.New("SNS topic ARN does not match")
	// ErrSNSConfirmFailed indicates confirming an SNS SubscriptionConfirmation URL failed.
	ErrSNSConfirmFailed = errors.New("SNS subscription confirmation failed")

	snsHostPattern = regexp.MustCompile(`^sns\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?$`)
)

// SNSMessage is an Amazon SNS HTTPS JSON envelope.
type SNSMessage struct {
	Type             string `json:"Type"`
	MessageID        string `json:"MessageId"`
	TopicARN         string `json:"TopicArn"`
	Subject          string `json:"Subject"`
	Message          string `json:"Message"`
	Timestamp        string `json:"Timestamp"`
	SignatureVersion string `json:"SignatureVersion"`
	Signature        string `json:"Signature"`
	SigningCertURL   string `json:"SigningCertURL"`
	SubscribeURL     string `json:"SubscribeURL"`
	Token            string `json:"Token"`
}

// SESRecipientEvent is one recipient affected by an SES delivery, bounce, complaint, or delay event.
type SESRecipientEvent struct {
	Email  string
	Status string
}

// SESEvent is the normalized Amazon SES event parsed from an SNS Notification Message body.
type SESEvent struct {
	EventType         string
	ProviderMessageID string
	BounceType        string
	BounceSubType     string
	ComplaintType     string
	RejectReason      string
	FeedbackID        string
	OccurredAt        time.Time
	// SentAt is when SES took the message; zero when the event does not say.
	SentAt     time.Time
	Recipients []SESRecipientEvent
}

// SNSVerifier verifies Amazon SNS HTTPS signatures, TopicArn allowlists, and subscription confirmations.
type SNSVerifier struct {
	allowedTopicARN string
	client          httpDoer
	allowURL        func(*url.URL, bool) bool
	now             func() time.Time

	mu    sync.Mutex
	certs map[string]*x509.Certificate
}

// NewSNSVerifier creates a production SNS verifier locked to allowedTopicARN and official AWS SNS endpoints.
func NewSNSVerifier(allowedTopicARN string) *SNSVerifier {
	return NewSNSVerifierWithClient(
		allowedTopicARN,
		&http.Client{Timeout: snsHTTPTimeout, CheckRedirect: disallowSNSRedirects},
		defaultAllowSNSURL,
		time.Now,
	)
}

func disallowSNSRedirects(*http.Request, []*http.Request) error {
	return http.ErrUseLastResponse
}

// NewSNSVerifierWithClient builds an SNSVerifier with injectable HTTP client, URL policy, and clock for tests.
func NewSNSVerifierWithClient(
	allowedTopicARN string,
	client httpDoer,
	allowURL func(parsed *url.URL, requirePEM bool) bool,
	now func() time.Time,
) *SNSVerifier {
	if client == nil {
		client = &http.Client{Timeout: snsHTTPTimeout, CheckRedirect: disallowSNSRedirects}
	} else if hc, ok := client.(*http.Client); ok {
		cloned := *hc
		if cloned.CheckRedirect == nil {
			cloned.CheckRedirect = disallowSNSRedirects
		}
		client = &cloned
	}
	if allowURL == nil {
		allowURL = defaultAllowSNSURL
	}
	if now == nil {
		now = time.Now
	}
	return &SNSVerifier{
		allowedTopicARN: strings.TrimSpace(allowedTopicARN),
		client:          client,
		allowURL:        allowURL,
		now:             now,
		certs:           make(map[string]*x509.Certificate),
	}
}

// Verify parses raw, enforces TopicArn matching, validates the SigningCertURL, fetches and caches
// the X.509 certificate, and verifies the RSA signature over the canonical SNS string-to-sign.
func (v *SNSVerifier) Verify(ctx context.Context, raw []byte) (*SNSMessage, error) {
	if v == nil || v.allowedTopicARN == "" {
		return nil, ErrNotConfigured
	}
	if len(raw) == 0 || len(raw) > MaxSNSNotificationBytes {
		return nil, ErrSNSInvalidPayload
	}
	var msg SNSMessage
	if err := json.Unmarshal(raw, &msg); err != nil {
		return nil, ErrSNSInvalidPayload
	}
	if msg.Type != "Notification" && msg.Type != "SubscriptionConfirmation" && msg.Type != "UnsubscribeConfirmation" {
		return nil, ErrSNSInvalidPayload
	}
	if msg.MessageID == "" || msg.Timestamp == "" || msg.TopicARN == "" {
		return nil, ErrSNSInvalidPayload
	}
	if msg.TopicARN != v.allowedTopicARN {
		return nil, ErrSNSTopicMismatch
	}
	now := v.now().UTC()
	ts, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(msg.Timestamp))
	if err != nil || now.Sub(ts) > snsMaxMessageAge || ts.Sub(now) > snsMaxFutureSkew {
		return nil, ErrSNSInvalidSignature
	}
	if msg.Signature == "" || msg.SigningCertURL == "" {
		return nil, ErrSNSInvalidSignature
	}
	var algo x509.SignatureAlgorithm
	switch msg.SignatureVersion {
	case "1":
		algo = x509.SHA1WithRSA
	case "2":
		algo = x509.SHA256WithRSA
	default:
		return nil, ErrSNSInvalidSignature
	}
	certURL, err := url.Parse(msg.SigningCertURL)
	if err != nil || !v.allowURL(certURL, true) {
		return nil, ErrSNSInvalidSignature
	}
	sig, err := base64.StdEncoding.DecodeString(msg.Signature)
	if err != nil || len(sig) == 0 {
		return nil, ErrSNSInvalidSignature
	}
	cert, err := v.loadCertificate(ctx, msg.SigningCertURL)
	if err != nil {
		return nil, ErrSNSInvalidSignature
	}
	if now.Before(cert.NotBefore) || now.After(cert.NotAfter) {
		return nil, ErrSNSInvalidSignature
	}
	canonical, err := snsCanonicalString(&msg)
	if err != nil {
		return nil, ErrSNSInvalidPayload
	}
	if err := cert.CheckSignature(algo, []byte(canonical), sig); err != nil {
		return nil, ErrSNSInvalidSignature
	}
	return &msg, nil
}

// ConfirmSubscription validates msg.SubscribeURL and performs a bounded GET request to complete
// an Amazon SNS HTTPS subscription confirmation handshake.
func (v *SNSVerifier) ConfirmSubscription(ctx context.Context, msg *SNSMessage) error {
	if v == nil || msg == nil || msg.Type != "SubscriptionConfirmation" || msg.SubscribeURL == "" {
		return ErrSNSInvalidPayload
	}
	parsed, err := url.Parse(msg.SubscribeURL)
	if err != nil || !v.allowURL(parsed, false) {
		return ErrSNSInvalidSignature
	}
	reqCtx, cancel := context.WithTimeout(ctx, snsHTTPTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, msg.SubscribeURL, nil)
	if err != nil {
		return ErrSNSConfirmFailed
	}
	resp, err := v.client.Do(req)
	if err != nil {
		return ErrSNSConfirmFailed
	}
	defer resp.Body.Close()
	//nolint:errcheck // The status confirms the subscription; draining the body only helps reuse the connection.
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxSNSCertBytes))
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return ErrSNSConfirmFailed
	}
	return nil
}

func (v *SNSVerifier) loadCertificate(ctx context.Context, certURL string) (*x509.Certificate, error) {
	v.mu.Lock()
	cached := v.certs[certURL]
	v.mu.Unlock()
	if cached != nil {
		return cached, nil
	}

	reqCtx, cancel := context.WithTimeout(ctx, snsHTTPTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, certURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := v.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return nil, fmt.Errorf("fetch signing cert: http %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxSNSCertBytes+1))
	if err != nil || len(raw) > maxSNSCertBytes {
		return nil, errors.New("signing cert unreadable or too large")
	}
	block, _ := pem.Decode(raw)
	if block == nil {
		return nil, errors.New("signing cert is not PEM")
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return nil, err
	}

	v.mu.Lock()
	if len(v.certs) >= maxSNSCertCacheSize {
		v.certs = make(map[string]*x509.Certificate, maxSNSCertCacheSize)
	}
	v.certs[certURL] = cert
	v.mu.Unlock()
	return cert, nil
}

func defaultAllowSNSURL(parsed *url.URL, requirePEM bool) bool {
	if parsed == nil || parsed.Scheme != "https" || parsed.User != nil || parsed.Port() != "" || parsed.Fragment != "" {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	if !snsHostPattern.MatchString(host) {
		return false
	}
	if strings.Contains(parsed.Path, "..") {
		return false
	}
	if requirePEM {
		if parsed.RawQuery != "" || !strings.HasSuffix(strings.ToLower(parsed.Path), ".pem") {
			return false
		}
	}
	return true
}

func snsCanonicalString(msg *SNSMessage) (string, error) {
	var b strings.Builder
	writePair := func(k, v string) {
		b.WriteString(k)
		b.WriteByte('\n')
		b.WriteString(v)
		b.WriteByte('\n')
	}
	switch msg.Type {
	case "Notification":
		writePair("Message", msg.Message)
		writePair("MessageId", msg.MessageID)
		if msg.Subject != "" {
			writePair("Subject", msg.Subject)
		}
		writePair("Timestamp", msg.Timestamp)
		writePair("TopicArn", msg.TopicARN)
		writePair("Type", msg.Type)
	case "SubscriptionConfirmation", "UnsubscribeConfirmation":
		if msg.SubscribeURL == "" || msg.Token == "" {
			return "", ErrSNSInvalidPayload
		}
		writePair("Message", msg.Message)
		writePair("MessageId", msg.MessageID)
		writePair("SubscribeURL", msg.SubscribeURL)
		writePair("Timestamp", msg.Timestamp)
		writePair("Token", msg.Token)
		writePair("TopicArn", msg.TopicARN)
		writePair("Type", msg.Type)
	default:
		return "", ErrSNSInvalidPayload
	}
	return b.String(), nil
}

type sesSNSBody struct {
	EventType        string `json:"eventType"`
	NotificationType string `json:"notificationType"`
	Mail             struct {
		MessageID   string   `json:"messageId"`
		Timestamp   string   `json:"timestamp"`
		Destination []string `json:"destination"`
	} `json:"mail"`
	Bounce *struct {
		BounceType        string `json:"bounceType"`
		BounceSubType     string `json:"bounceSubType"`
		Timestamp         string `json:"timestamp"`
		FeedbackID        string `json:"feedbackId"`
		BouncedRecipients []struct {
			EmailAddress string `json:"emailAddress"`
			Status       string `json:"status"`
		} `json:"bouncedRecipients"`
	} `json:"bounce"`
	Complaint *struct {
		ComplaintFeedbackType string `json:"complaintFeedbackType"`
		Timestamp             string `json:"timestamp"`
		FeedbackID            string `json:"feedbackId"`
		ComplainedRecipients  []struct {
			EmailAddress string `json:"emailAddress"`
		} `json:"complainedRecipients"`
	} `json:"complaint"`
	Delivery *struct {
		Timestamp  string   `json:"timestamp"`
		Recipients []string `json:"recipients"`
	} `json:"delivery"`
	Reject *struct {
		Reason string `json:"reason"`
	} `json:"reject"`
	DeliveryDelay *struct {
		Timestamp         string `json:"timestamp"`
		DelayedRecipients []struct {
			EmailAddress string `json:"emailAddress"`
			Status       string `json:"status"`
		} `json:"delayedRecipients"`
	} `json:"deliveryDelay"`
}

// ParseSESNotification decodes the inner SES event JSON from a verified SNS Notification message.
func ParseSESNotification(msg *SNSMessage, now time.Time) (*SESEvent, error) {
	if msg == nil || msg.Type != "Notification" || strings.TrimSpace(msg.Message) == "" {
		return nil, ErrSNSInvalidPayload
	}
	var body sesSNSBody
	if err := json.Unmarshal([]byte(msg.Message), &body); err != nil {
		return nil, ErrSNSInvalidPayload
	}
	eventType := strings.TrimSpace(body.EventType)
	if eventType == "" {
		eventType = strings.TrimSpace(body.NotificationType)
	}
	if eventType == "" {
		return nil, ErrSNSInvalidPayload
	}
	// AWS SES emits AmazonSnsSubscriptionSucceeded without mail.messageId when a topic is bound.
	if eventType == "AmazonSnsSubscriptionSucceeded" {
		return &SESEvent{
			EventType:  eventType,
			OccurredAt: parseSESTimestamp(msg.Timestamp, "", now),
		}, nil
	}
	providerMessageID := normalizeProviderMessageID(body.Mail.MessageID)
	if providerMessageID == "" {
		return nil, ErrSNSInvalidPayload
	}

	ev := &SESEvent{
		EventType:         eventType,
		ProviderMessageID: providerMessageID,
		OccurredAt:        parseSESTimestamp(body.Mail.Timestamp, msg.Timestamp, now),
	}

	if sentAt, err := time.Parse(time.RFC3339Nano, body.Mail.Timestamp); err == nil {
		ev.SentAt = sentAt.UTC()
	}

	switch eventType {
	case "Bounce":
		if body.Bounce == nil || len(body.Bounce.BouncedRecipients) == 0 {
			return nil, ErrSNSInvalidPayload
		}
		ev.BounceType = strings.TrimSpace(body.Bounce.BounceType)
		ev.BounceSubType = strings.TrimSpace(body.Bounce.BounceSubType)
		ev.FeedbackID = strings.TrimSpace(body.Bounce.FeedbackID)
		ev.OccurredAt = parseSESTimestamp(body.Bounce.Timestamp, msg.Timestamp, now)
		for _, r := range body.Bounce.BouncedRecipients {
			email := strings.ToLower(strings.TrimSpace(r.EmailAddress))
			if email != "" {
				ev.Recipients = append(ev.Recipients, SESRecipientEvent{
					Email:  email,
					Status: strings.TrimSpace(r.Status),
				})
			}
		}
	case "Complaint":
		if body.Complaint == nil || len(body.Complaint.ComplainedRecipients) == 0 {
			return nil, ErrSNSInvalidPayload
		}
		ev.ComplaintType = strings.TrimSpace(body.Complaint.ComplaintFeedbackType)
		ev.FeedbackID = strings.TrimSpace(body.Complaint.FeedbackID)
		ev.OccurredAt = parseSESTimestamp(body.Complaint.Timestamp, msg.Timestamp, now)
		for _, r := range body.Complaint.ComplainedRecipients {
			email := strings.ToLower(strings.TrimSpace(r.EmailAddress))
			if email != "" {
				ev.Recipients = append(ev.Recipients, SESRecipientEvent{Email: email})
			}
		}
	case "Delivery":
		if body.Delivery == nil || len(body.Delivery.Recipients) == 0 {
			return nil, ErrSNSInvalidPayload
		}
		ev.OccurredAt = parseSESTimestamp(body.Delivery.Timestamp, msg.Timestamp, now)
		for _, rawEmail := range body.Delivery.Recipients {
			email := strings.ToLower(strings.TrimSpace(rawEmail))
			if email != "" {
				ev.Recipients = append(ev.Recipients, SESRecipientEvent{Email: email})
			}
		}
	case "Reject":
		if body.Reject != nil {
			ev.RejectReason = strings.TrimSpace(body.Reject.Reason)
		}
		for _, rawEmail := range body.Mail.Destination {
			email := strings.ToLower(strings.TrimSpace(rawEmail))
			if email != "" {
				ev.Recipients = append(ev.Recipients, SESRecipientEvent{Email: email})
			}
		}
	case "DeliveryDelay":
		if body.DeliveryDelay == nil || len(body.DeliveryDelay.DelayedRecipients) == 0 {
			return nil, ErrSNSInvalidPayload
		}
		ev.OccurredAt = parseSESTimestamp(body.DeliveryDelay.Timestamp, msg.Timestamp, now)
		for _, r := range body.DeliveryDelay.DelayedRecipients {
			email := strings.ToLower(strings.TrimSpace(r.EmailAddress))
			if email != "" {
				ev.Recipients = append(ev.Recipients, SESRecipientEvent{
					Email:  email,
					Status: strings.TrimSpace(r.Status),
				})
			}
		}
	case "Send":
		for _, rawEmail := range body.Mail.Destination {
			email := strings.ToLower(strings.TrimSpace(rawEmail))
			if email != "" {
				ev.Recipients = append(ev.Recipients, SESRecipientEvent{Email: email})
			}
		}
	case "Open", "Click":
		// Non-tracked SES configuration-set events are acknowledged as 200 no-ops.
		return ev, nil
	default:
		return nil, ErrSNSInvalidPayload
	}

	if len(ev.Recipients) == 0 && eventType != "Reject" && eventType != "Send" {
		return nil, ErrSNSInvalidPayload
	}
	return ev, nil
}

func parseSESTimestamp(primary, fallback string, now time.Time) time.Time {
	for _, raw := range []string{primary, fallback} {
		if raw == "" {
			continue
		}
		if parsed, err := time.Parse(time.RFC3339Nano, raw); err == nil && !parsed.After(now.Add(time.Hour)) {
			return parsed.UTC()
		}
	}
	return now.UTC()
}
