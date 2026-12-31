package mailtransport

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/fastagi/zmail/api/internal/infra/config"
)

// ErrNotConfigured means no outbound provider is configured for this process.
var ErrNotConfigured = errors.New("mail transport is not configured")

// Message is one outbound message handed to a provider.
type Message struct {
	FromAddress string
	FromName    string
	To          []string
	Cc          []string
	// Bcc are blind copies: delivered like To and Cc but never written into a header.
	Bcc      []string
	Subject  string
	TextBody string
	HTMLBody string
	// MessageID is the RFC 5322 Message-ID Zmail chose for the message, without angle brackets.
	MessageID string
	// InReplyTo is an RFC 5322 message identifier without angle brackets.
	InReplyTo string
	// References are the RFC 5322 message identifiers of the thread, oldest first, without
	// angle brackets.
	References []string
	// Attachments are files sent with the message.
	Attachments []Attachment
	// Headers are extra headers such as List-Unsubscribe.
	Headers map[string]string
}

// Attachment is one file of an outbound message.
type Attachment struct {
	Filename    string
	ContentType string
	Content     []byte
	// ContentID is the part's Content-ID without angle brackets; an HTML body may show the part by
	// cid:<ContentID>. Empty when the part has none.
	ContentID string
	// Inline places the part in the body instead of listing it as an attachment.
	Inline bool
}

// Error reports a provider rejection with a stable, non-sensitive code.
type Error struct {
	Code string
	// Permanent tells that retrying the same message cannot succeed.
	Permanent bool
	// Responded tells that the provider answered with an HTTP status it took a decision with. When
	// false the provider may have accepted the message before the answer was lost or unreadable, so
	// a resend could deliver it twice.
	Responded bool
	// StatusCode is the HTTP status returned by the provider when Responded is true.
	StatusCode int
	// RateLimited tells that the provider rejected the send due to rate limiting or quota limits.
	RateLimited bool
	// TooLarge tells that the message is larger than this provider carries. It was measured before
	// any upload, so nothing was sent and a provider with a higher limit may still take it.
	TooLarge bool
}

// FailureMessageTooLarge is the failure code of a message no allowed provider can carry.
const FailureMessageTooLarge = "transport.message_too_large"

// Encoded message sizes the providers accept, attachments and MIME encoding included.
const (
	// CloudflareMaxMessageBytes is Cloudflare Email Sending's total message size limit.
	CloudflareMaxMessageBytes = 25 << 20
	// SESMaxMessageBytes is Amazon SES v2's limit, read as decimal megabytes to stay inside it.
	SESMaxMessageBytes = 40_000_000
)

// tooLarge is the refusal of a message measured to exceed a provider's limit.
func tooLarge() *Error {
	return &Error{Code: FailureMessageTooLarge, Permanent: true, TooLarge: true}
}

// IsTooLarge reports whether err says the message exceeds what the provider carries.
func IsTooLarge(err error) bool {
	var transportErr *Error
	return errors.As(err, &transportErr) && transportErr != nil && transportErr.TooLarge
}

// payloadTimeout extends a provider call's base timeout by one second per MiB of request
// payload, so a large message is not cut off mid-upload on a slow link.
func payloadTimeout(base time.Duration, payloadBytes int) time.Duration {
	return base + time.Duration(payloadBytes>>20)*time.Second
}

// encodedBase64Size is the size of content as a base64 MIME part body with CRLF line breaks.
func encodedBase64Size(contentBytes int) int {
	encoded := (contentBytes + 2) / 3 * 4
	return encoded + (encoded/mimeBase64LineLength+1)*2
}

func (e *Error) Error() string {
	if e == nil || e.Code == "" {
		return "mail transport failed"
	}
	return "mail transport failed: " + e.Code
}

// FailoverEligible reports whether this error is safe and appropriate to fail over to a secondary
// transport: the primary provider definitively rejected the send with a rate-limit/quota error or
// a 5xx server failure, so it did not accept the message. A message measured too large for the
// primary was never uploaded, so the alternate may take it too.
func (e *Error) FailoverEligible() bool {
	if e != nil && e.TooLarge {
		return true
	}
	return e != nil && e.Responded &&
		(e.RateLimited || e.StatusCode == http.StatusTooManyRequests || (e.StatusCode >= 500 && e.StatusCode < 600))
}

// ShouldFailover reports whether err wraps a failover-eligible *Error.
func ShouldFailover(err error) bool {
	var transportErr *Error
	return errors.As(err, &transportErr) && transportErr.FailoverEligible()
}

// Result is what the provider reported when it accepted a message. A recipient appears in at
// most one list; a provider that reports nothing per recipient leaves them all empty.
type Result struct {
	// Provider names the outbound transport that processed the message (e.g. "cloudflare", "ses", "log").
	Provider string
	// RFCMessageID is the wire identifier when the provider assigns it.
	RFCMessageID string
	// MessageID is the provider's identifier for the message, without angle brackets. Later
	// delivery events name the message by it.
	MessageID string
	// Delivered recipients were handed to their mail server during the send call.
	Delivered []string
	// Queued recipients were accepted and will be attempted later.
	Queued []string
	// Bounced recipients were permanently refused.
	Bounced []string
	// Suppressed recipients were not attempted because the provider's suppression list has them.
	Suppressed []string
}

// Transport sends one outbound message through a provider. An error means no recipient was
// accepted; the Result may still say why.
type Transport interface {
	Send(ctx context.Context, mail Message) (Result, error)
}

// New selects the outbound transport from typed configuration. An unknown or unset provider
// yields a transport that refuses to send, so a misconfigured process fails closed.
func New(cfg *config.Config) Transport {
	if cfg == nil {
		return unconfigured{}
	}
	mailbox := cfg.Mailbox.Resolved(cfg.IsProduction())
	switch mailbox.Provider {
	case config.MailboxProviderCloudflare:
		return NewCloudflare(mailbox)
	case config.MailboxProviderSES:
		return NewSES(mailbox)
	case config.MailboxProviderLog:
		return NewLog(nil)
	default:
		return unconfigured{}
	}
}

// NewSESFromConfig builds an Amazon SES transport when SES credentials are configured, or returns
// nil when SES is not configured for this process.
func NewSESFromConfig(cfg *config.Config) *SES {
	if cfg == nil {
		return nil
	}
	mailbox := cfg.Mailbox.Resolved(cfg.IsProduction())
	if !mailbox.SESConfigured() {
		return nil
	}
	return NewSES(mailbox)
}

type unconfigured struct{}

func (unconfigured) Send(_ context.Context, _ Message) (Result, error) {
	return Result{}, ErrNotConfigured
}
