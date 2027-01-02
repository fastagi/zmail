package mailbox

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
)

// MaxSESDeliveryEventBytes bounds one Amazon SNS HTTPS notification carrying SES events.
const MaxSESDeliveryEventBytes = mailtransport.MaxSNSNotificationBytes

// sesUnmatchedRetryWindow is how long after its send an event that matches no message is refused,
// so that SNS retries it: SES can report a bounce before the send call has recorded its message id.
const sesUnmatchedRetryWindow = 5 * time.Minute

// SESDeliveryEventResult reports the outcome of one verified Amazon SNS webhook call.
type SESDeliveryEventResult struct {
	Type       string
	Confirmed  bool
	EventType  string
	Recorded   int
	Duplicates int
	Unmatched  int
}

// RecordSESEvent verifies an Amazon SNS HTTPS message carrying SES events, confirms
// SubscriptionConfirmation requests, and ingests Bounce, Complaint, Delivery, Reject,
// DeliveryDelay, and Send notifications through the shared delivery event pipeline.
func (s *service) RecordSESEvent(ctx context.Context, raw []byte) (SESDeliveryEventResult, error) {
	if s.snsVerifier == nil {
		return SESDeliveryEventResult{}, ErrMailInboundDisabled
	}
	if len(raw) == 0 {
		return SESDeliveryEventResult{}, ErrMailDeliveryEventInvalid
	}
	if len(raw) > mailtransport.MaxSNSNotificationBytes {
		return SESDeliveryEventResult{}, ErrMailInboundTooLarge
	}

	msg, err := s.snsVerifier.Verify(ctx, raw)
	if err != nil {
		return SESDeliveryEventResult{}, mapSNSError(err)
	}

	switch msg.Type {
	case "SubscriptionConfirmation":
		if err := s.snsVerifier.ConfirmSubscription(ctx, msg); err != nil {
			return SESDeliveryEventResult{}, mapSNSError(err)
		}
		return SESDeliveryEventResult{
			Type:      msg.Type,
			Confirmed: true,
		}, nil
	case "UnsubscribeConfirmation":
		return SESDeliveryEventResult{
			Type: msg.Type,
		}, nil
	case "Notification":
		sesEvent, err := mailtransport.ParseSESNotification(msg, s.now())
		if err != nil {
			return SESDeliveryEventResult{}, mapSNSError(err)
		}
		events := sesEventToMailEvents(msg.MessageID, sesEvent)
		out := SESDeliveryEventResult{
			Type:      msg.Type,
			EventType: sesEvent.EventType,
		}
		for _, mailEvent := range events {
			res, err := s.ingestProviderEvent(ctx, sesEvent.ProviderMessageID, mailEvent)
			if errors.Is(err, ErrMailMessageNotFound) {
				if !sesEvent.SentAt.IsZero() && s.now().Sub(sesEvent.SentAt) < sesUnmatchedRetryWindow {
					return SESDeliveryEventResult{}, ErrMailDeliveryEventEarly
				}
				out.Unmatched++
				continue
			}
			if err != nil {
				return SESDeliveryEventResult{}, err
			}
			if res.Recorded {
				out.Recorded++
			} else {
				out.Duplicates++
			}
		}
		return out, nil
	default:
		return SESDeliveryEventResult{}, ErrMailDeliveryEventInvalid
	}
}

func mapSNSError(err error) error {
	switch {
	case errors.Is(err, mailtransport.ErrNotConfigured):
		return ErrMailInboundDisabled
	case errors.Is(err, mailtransport.ErrSNSInvalidSignature), errors.Is(err, mailtransport.ErrSNSTopicMismatch):
		return ErrMailInboundSignature
	case errors.Is(err, mailtransport.ErrSNSInvalidPayload):
		return ErrMailDeliveryEventInvalid
	case errors.Is(err, mailtransport.ErrSNSConfirmFailed):
		return ErrMailDeliveryFailed
	default:
		return err
	}
}

func sesEventToMailEvents(snsMessageID string, ev *mailtransport.SESEvent) []domain.MailEvent {
	var eventType domain.MailEventType
	switch ev.EventType {
	case "Bounce":
		switch strings.ToLower(ev.BounceType) {
		case "permanent":
			eventType = domain.MailEventBounced
		case "transient":
			eventType = domain.MailEventDeferred
		default:
			eventType = domain.MailEventFailed
		}
	case "Complaint":
		eventType = domain.MailEventComplained
	case "Delivery":
		eventType = domain.MailEventDelivered
	case "Reject":
		eventType = domain.MailEventRejected
	case "DeliveryDelay":
		eventType = domain.MailEventDeferred
	case "Send":
		eventType = domain.MailEventAccepted
	default:
		return nil
	}

	baseID := strings.TrimSpace(ev.FeedbackID)
	if baseID == "" {
		baseID = strings.TrimSpace(snsMessageID)
	}

	if len(ev.Recipients) == 0 {
		return []domain.MailEvent{{
			Type:            eventType,
			ProviderEventID: buildSESEventID(baseID, string(eventType), ""),
			OccurredAt:      ev.OccurredAt,
			Detail:          eventDetail(ev.RejectReason, ev.BounceSubType, ev.ComplaintType),
		}}
	}

	out := make([]domain.MailEvent, 0, len(ev.Recipients))
	for _, r := range ev.Recipients {
		recipient, ok := normalizeRecipient(r.Email)
		if !ok {
			continue
		}
		out = append(out, domain.MailEvent{
			Type:            eventType,
			Recipient:       recipient,
			ProviderEventID: buildSESEventID(baseID, string(eventType), recipient),
			OccurredAt:      ev.OccurredAt,
			Detail:          eventDetail(r.Status, ev.BounceSubType, ev.ComplaintType, ev.RejectReason),
		})
	}
	return out
}

// buildSESEventID constructs a deterministic, bounded (<=128 chars) provider event identifier so
// retried SNS deliveries are idempotent per message event and recipient.
func buildSESEventID(baseID, eventType, recipient string) string {
	sum := sha256.Sum256([]byte(baseID + "|" + eventType + "|" + recipient))
	return "ses:" + hex.EncodeToString(sum[:16])
}
