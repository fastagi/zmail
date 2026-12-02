package mailbox

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
)

const (
	// minScheduleLead is the earliest a scheduled send may be set ahead of now.
	minScheduleLead = time.Minute
	// maxScheduleAhead bounds how far ahead a single email may be scheduled.
	maxScheduleAhead = 365 * 24 * time.Hour
	// maxSnoozeAhead bounds how far ahead an inbox message may be snoozed.
	maxSnoozeAhead = 365 * 24 * time.Hour
)

var _ domain.MailSnoozeWaker = (*service)(nil)

// validateScheduledAt verifies that a non-nil schedule time is at least 1 minute in the future
// and at most 365 days ahead, returning its normalized UTC copy.
func validateScheduledAt(now time.Time, scheduledAt *time.Time) (*time.Time, error) {
	if scheduledAt == nil {
		return nil, nil
	}
	at := scheduledAt.UTC()
	if at.Before(now.Add(minScheduleLead)) || at.After(now.Add(maxScheduleAhead)) {
		return nil, fmt.Errorf("%w: scheduled_at", ErrMailMessageInvalid)
	}
	return &at, nil
}

// queueForSchedule stores an outbound message as queued with reason "scheduled" without calling
// the mail transport yet; the mail worker dispatches it once scheduled_at is reached.
func (s *service) queueForSchedule(
	ctx context.Context,
	mailbox *domain.Mailbox,
	message *domain.MailMessage,
) (*domain.MailMessage, bool, error) {
	var (
		replayedMessage *domain.MailMessage
		replayed        bool
	)
	err := s.repo.InTransaction(ctx, func(tx context.Context) error {
		if lockErr := s.repo.LockSendLane(tx, mailbox.OrganizationID, message.SendLane); lockErr != nil {
			return lockErr
		}
		if message.IdempotencyKey != "" {
			existing, findErr := s.repo.FindMessageByIdempotencyKey(tx, mailbox.ID, message.IdempotencyKey)
			if findErr == nil {
				var replayErr error
				replayedMessage, replayErr = replayOutbound(mailbox, existing, message.IdempotencyFingerprint)
				replayed = true
				return replayErr
			}
			if !errors.Is(findErr, ErrMailMessageNotFound) {
				return findErr
			}
		}
		laneLimit, limitErr := s.organizationLaneLimit(tx, mailbox.OrganizationID, message.SendLane)
		if limitErr != nil {
			return limitErr
		}
		effectiveLimit := s.effectiveSendLimit(mailbox, laneLimit)
		cost := int64(message.EffectiveRecipientCount())
		if effectiveLimit <= 0 || cost > int64(effectiveLimit) {
			return ErrMailSendLimitReached
		}
		if freezeErr := s.checkPublicMailboxFrozen(tx, mailbox); freezeErr != nil {
			return freezeErr
		}
		if s.enforcePublicDomainGuardrails(mailbox) {
			scheduled, countErr := s.repo.CountScheduledSends(tx, mailbox.OrganizationID, mailbox.ID)
			if countErr != nil {
				return countErr
			}
			if scheduled+cost > int64(effectiveLimit) {
				return ErrMailSendLimitReached
			}
		}
		orgScheduled, countErr := s.repo.CountScheduledSends(tx, mailbox.OrganizationID, 0)
		if countErr != nil {
			return countErr
		}
		if orgScheduled+cost > int64(laneLimit) {
			return ErrMailSendLimitReached
		}

		message.Status = domain.MailStatusQueued
		message.QueuedReason = domain.MailQueuedForSchedule
		message.SendAttemptedAt = nil
		fingerprint := message.IdempotencyFingerprint
		created, createErr := s.repo.CreateMessage(tx, message)
		if createErr != nil {
			return createErr
		}
		if !created {
			var replayErr error
			replayedMessage, replayErr = replayOutbound(mailbox, message, fingerprint)
			replayed = true
			return replayErr
		}
		return nil
	})
	if err != nil {
		return nil, false, err
	}
	if replayed {
		return replayedMessage, false, nil
	}
	// The stored copy keeps the attachments for the worker; the response carries metadata only.
	for i := range message.Attachments {
		message.Attachments[i].Content = nil
	}
	return message, true, nil
}

// WakeDueSnoozedMessages clears snoozed_until and marks unread every inbox message whose snooze
// deadline has elapsed at now.
func (s *service) WakeDueSnoozedMessages(ctx context.Context, now time.Time) (int, error) {
	if s.snooze == nil {
		return 0, nil
	}
	woken, err := s.snooze.WakeDueSnoozedMessages(ctx, now.UTC())
	if err != nil {
		return 0, err
	}
	if woken > 0 {
		slog.InfoContext(ctx, "mail_snooze.woken", slog.Int("count", woken))
	}
	return woken, nil
}

// wakeSnoozedOpportunistically runs a cheap partial-index wake before inbox reads so messages
// whose snooze window just elapsed appear immediately as unread.
func (s *service) wakeSnoozedOpportunistically(ctx context.Context) {
	if s.snooze == nil {
		return
	}
	if _, err := s.WakeDueSnoozedMessages(ctx, s.now().UTC()); err != nil {
		slog.WarnContext(ctx, "mail_snooze.opportunistic_wake_failed", slog.String("error", err.Error()))
	}
}
