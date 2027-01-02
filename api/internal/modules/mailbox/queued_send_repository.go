package mailbox

import (
	"context"
	"time"

	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/domain"
)

var _ domain.MailSnoozeRepository = (*repository)(nil)

// CountWaitingSends sums the recipients of the organization's messages waiting for room in the
// send limit. Future scheduled sends are excluded so scheduling an email never blocks immediate sends.
func (r *repository) CountWaitingSends(ctx context.Context, organizationID uint) (int64, error) {
	if r.db == nil {
		return 0, domain.ErrServiceUnavailable
	}
	var count int64
	err := r.conn(ctx).Model(&MailMessagePO{}).
		Select("COALESCE(SUM(mail_messages.recipient_count), 0)").
		Joins("JOIN mailboxes ON mailboxes.id = mail_messages.mailbox_id").
		Where("mailboxes.organization_id = ? AND mail_messages.queued_reason = ?",
			organizationID, domain.MailQueuedForSendLimit).
		Scan(&count).Error
	return count, err
}

// CountLeasedSends sums recipients of queued messages currently held under an active worker lease
// at now so direct sends cannot consume capacity already leased to due scheduled or waiting sends.
func (r *repository) CountLeasedSends(ctx context.Context, organizationID uint, now time.Time) (int64, error) {
	if r.db == nil {
		return 0, domain.ErrServiceUnavailable
	}
	var held int64
	err := r.conn(ctx).Model(&MailMessagePO{}).
		Select("COALESCE(SUM(mail_messages.recipient_count), 0)").
		Joins("JOIN mailboxes ON mailboxes.id = mail_messages.mailbox_id").
		Where("mailboxes.organization_id = ? AND mail_messages.queued_reason IS NOT NULL AND mail_messages.send_lease_until > ?",
			organizationID, now.UTC()).
		Scan(&held).Error
	return held, err
}

// CountScheduledSends sums the recipients of pending scheduled outbound messages outside the trash.
// When mailboxID is non-zero the count is scoped to that mailbox; when zero it counts across the organization.
func (r *repository) CountScheduledSends(ctx context.Context, organizationID, mailboxID uint) (int64, error) {
	if r.db == nil {
		return 0, domain.ErrServiceUnavailable
	}
	var count int64
	query := r.conn(ctx).Model(&MailMessagePO{}).
		Select("COALESCE(SUM(mail_messages.recipient_count), 0)").
		Joins("JOIN mailboxes ON mailboxes.id = mail_messages.mailbox_id").
		Where("mailboxes.organization_id = ? AND mail_messages.queued_reason = ? AND mail_messages.placement <> ?",
			organizationID, domain.MailQueuedForSchedule, string(domain.MailPlacementTrash))
	if mailboxID != 0 {
		query = query.Where("mail_messages.mailbox_id = ?", mailboxID)
	}
	err := query.Scan(&count).Error
	return count, err
}

// DeferWaitingSend backs off a queued message until deferUntil: scheduled messages release their
// worker lease and advance scheduled_at so they do not hold lease slots or starve other mailboxes;
// non-scheduled waiting messages hold send_lease_until until deferUntil to prevent hot-loop spins.
func (r *repository) DeferWaitingSend(ctx context.Context, id uint, deferUntil time.Time) error {
	if r.db == nil {
		return domain.ErrServiceUnavailable
	}
	at := deferUntil.UTC()
	now := time.Now().UTC()
	return r.conn(ctx).Exec(`UPDATE mail_messages
		SET send_lease_until = CASE WHEN queued_reason = ? THEN NULL::timestamptz ELSE ?::timestamptz END,
		    scheduled_at = CASE
		      WHEN queued_reason = ? AND (scheduled_at IS NULL OR scheduled_at < ?) THEN ?
		      ELSE scheduled_at
		    END,
		    updated_at = ?
		WHERE id = ? AND queued_reason IS NOT NULL`,
		domain.MailQueuedForSchedule, at,
		domain.MailQueuedForSchedule, at, at,
		now, id,
	).Error
}

// PublicMailboxFreezeState returns the persisted operator freeze state plus 24h bounce and
// complaint counts recorded for one mailbox since since (including permanently deleted messages in
// mail_deleted_sends). When state is "unfrozen", only events after the unfreeze timestamp count so
// unfreezing clears a prior incident without disabling the circuit breaker for future abuse.
func (r *repository) PublicMailboxFreezeState(ctx context.Context, mailboxID uint, since time.Time) (string, int, int, error) {
	if r.db == nil {
		return "", 0, 0, domain.ErrServiceUnavailable
	}
	var row struct {
		State      string
		Bounces    int
		Complaints int
	}
	sinceUTC := since.UTC()
	err := r.conn(ctx).Raw(`WITH freeze_row AS (
			SELECT state, updated_at
			FROM mailbox_outbound_freezes
			WHERE mailbox_id = ?
		),
		live_events AS (
			SELECT
				COALESCE(SUM(CASE WHEN ev.type = 'bounced' THEN 1 ELSE 0 END), 0) AS bounces,
				COALESCE(SUM(CASE WHEN ev.type = 'complained' THEN 1 ELSE 0 END), 0) AS complaints
			FROM mail_message_events ev
			JOIN mail_messages msg ON msg.id = ev.message_id
			LEFT JOIN freeze_row f ON TRUE
			WHERE msg.mailbox_id = ?
			  AND ev.type IN ('bounced', 'complained')
			  AND ev.occurred_at >= ?
			  AND (f.state IS DISTINCT FROM 'unfrozen' OR ev.occurred_at > f.updated_at)
		),
		deleted_events AS (
			SELECT
				COALESCE(SUM(CASE WHEN ds.bounced THEN 1 ELSE 0 END), 0) AS bounces,
				COALESCE(SUM(CASE WHEN ds.complained THEN 1 ELSE 0 END), 0) AS complaints
			FROM mail_deleted_sends ds
			LEFT JOIN freeze_row f ON TRUE
			WHERE ds.mailbox_id = ?
			  AND ds.send_attempted_at >= ?
			  AND (f.state IS DISTINCT FROM 'unfrozen' OR ds.send_attempted_at > f.updated_at)
		)
		SELECT
			COALESCE((SELECT state FROM freeze_row), '') AS state,
			(SELECT bounces FROM live_events) + (SELECT bounces FROM deleted_events) AS bounces,
			(SELECT complaints FROM live_events) + (SELECT complaints FROM deleted_events) AS complaints`,
		mailboxID, mailboxID, sinceUTC, mailboxID, sinceUTC,
	).Scan(&row).Error
	return row.State, row.Bounces, row.Complaints, err
}

// WaitingSendOrganizations lists the organizations that have queued messages (waiting for room in
// the send limit or scheduled for later delivery) outside the trash.
func (r *repository) WaitingSendOrganizations(ctx context.Context) ([]uint, error) {
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	var organizations []uint
	err := r.conn(ctx).Model(&MailMessagePO{}).
		Joins("JOIN mailboxes ON mailboxes.id = mail_messages.mailbox_id").
		Where("mail_messages.queued_reason IS NOT NULL AND mail_messages.placement <> ?",
			string(domain.MailPlacementTrash)).
		Distinct().Order("mailboxes.organization_id").
		Pluck("mailboxes.organization_id", &organizations).Error
	return organizations, err
}

// LeaseWaitingSends leases the organization's oldest eligible waiting or due scheduled messages to
// one worker, bounded by the organization's remaining personal lane room.
func (r *repository) LeaseWaitingSends(
	ctx context.Context,
	organizationID uint,
	now, leaseUntil, windowStart time.Time,
	sendLimit, limit int,
) ([]*domain.MailMessage, error) {
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	if limit <= 0 {
		return nil, nil
	}
	var selected []MailMessagePO
	err := r.conn(ctx).Transaction(func(tx *gorm.DB) error {
		// One worker or direct sender at a time works out an organization's room; the lock ends
		// with the transaction.
		if err := lockSendLaneDB(tx, organizationID, domain.SendLanePersonal); err != nil {
			return err
		}
		// Only direct sends wait, so only the personal lane's attempts take their room.
		var held int64
		attempts, err := countLaneAttempts(tx, organizationID, domain.SendLanePersonal, windowStart)
		if err != nil {
			return err
		}
		if err := tx.Model(&MailMessagePO{}).
			Select("COALESCE(SUM(mail_messages.recipient_count), 0)").
			Joins("JOIN mailboxes ON mailboxes.id = mail_messages.mailbox_id").
			Where("mailboxes.organization_id = ? AND mail_messages.queued_reason IS NOT NULL AND mail_messages.send_lease_until > ?",
				organizationID, now).
			Scan(&held).Error; err != nil {
			return err
		}
		room := sendLimit - int(attempts) - int(held)
		if room <= 0 {
			return nil
		}
		var candidates []MailMessagePO
		if err := tx.Raw(`SELECT mail_messages.* FROM mail_messages
			JOIN mailboxes ON mailboxes.id = mail_messages.mailbox_id
			LEFT JOIN mailbox_outbound_freezes f ON f.mailbox_id = mailboxes.id
			WHERE mailboxes.organization_id = ?
			  AND COALESCE(f.state, '') <> ?
			  AND mail_messages.placement <> ?
			  AND (
			    mail_messages.queued_reason = ?
			    OR (mail_messages.queued_reason = ? AND mail_messages.scheduled_at IS NOT NULL AND mail_messages.scheduled_at <= ?)
			  )
			  AND (mail_messages.send_lease_until IS NULL OR mail_messages.send_lease_until <= ?)
			ORDER BY mail_messages.id
			LIMIT ?
			FOR UPDATE OF mail_messages SKIP LOCKED`,
			organizationID,
			domain.MailboxFreezeStateFrozen,
			string(domain.MailPlacementTrash),
			domain.MailQueuedForSendLimit,
			domain.MailQueuedForSchedule,
			now,
			now,
			min(room, limit),
		).Scan(&candidates).Error; err != nil {
			return err
		}
		if len(candidates) == 0 {
			return nil
		}
		ids := make([]uint, 0, len(candidates))
		for i := range candidates {
			cost := max(1, candidates[i].RecipientCount)
			if cost > sendLimit {
				// Message exceeds the org's entire limit (e.g. operator lowered the limit); skip so
				// it does not permanently block smaller messages behind it.
				continue
			}
			if cost > room {
				break
			}
			room -= cost
			selected = append(selected, candidates[i])
			ids = append(ids, candidates[i].ID)
		}
		if len(ids) == 0 {
			return nil
		}
		return tx.Model(&MailMessagePO{}).Where("id IN ?", ids).Update("send_lease_until", leaseUntil).Error
	})
	if err != nil {
		return nil, err
	}
	messages := make([]*domain.MailMessage, 0, len(selected))
	for i := range selected {
		messages = append(messages, selected[i].toDomain())
	}
	return messages, nil
}

// StartWaitingSend turns a waiting or scheduled message into a started attempt, clearing its
// queued_reason and scheduled_at.
func (r *repository) StartWaitingSend(ctx context.Context, id uint, attemptedAt time.Time) (bool, error) {
	if r.db == nil {
		return false, domain.ErrServiceUnavailable
	}
	result := r.conn(ctx).Model(&MailMessagePO{}).
		Where("id = ? AND queued_reason IS NOT NULL AND placement <> ?", id, string(domain.MailPlacementTrash)).
		Updates(map[string]any{
			"queued_reason":     nil,
			"scheduled_at":      nil,
			"send_lease_until":  nil,
			"send_attempted_at": attemptedAt,
			"updated_at":        time.Now().UTC(),
		})
	return result.RowsAffected == 1, result.Error
}

// cancelWaitingSends marks the waiting and scheduled messages that query selects failed, never to
// be sent.
func cancelWaitingSends(query *gorm.DB, failureCode string) error {
	return query.Model(&MailMessagePO{}).Where("queued_reason IS NOT NULL").
		Updates(map[string]any{
			"status":           string(domain.MailStatusFailed),
			"failure_code":     failureCode,
			"queued_reason":    nil,
			"scheduled_at":     nil,
			"send_lease_until": nil,
			"updated_at":       time.Now().UTC(),
		}).Error
}

// FailInterruptedSends fails started attempts of one lane that never recorded an outcome. The
// partial index idx_mail_messages_in_flight holds only messages in flight, so a round that finds
// none is cheap. A message whose outcome is being recorded right now is locked and skipped.
func (r *repository) FailInterruptedSends(
	ctx context.Context, lane domain.SendLane, before time.Time, failureCode string, limit int,
) ([]*domain.MailMessage, error) {
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	var rows []struct {
		MailMessagePO
		OrganizationID uint
	}
	// MATERIALIZED runs the locking subquery once: joined, it could run per row and pass the limit.
	err := r.conn(ctx).Raw(`WITH interrupted AS MATERIALIZED (
		  SELECT id FROM mail_messages
		  WHERE direction = 'outbound' AND status = 'queued' AND queued_reason IS NULL
		    AND send_lane = ? AND send_attempted_at < ?
		  ORDER BY send_attempted_at LIMIT ? FOR UPDATE SKIP LOCKED)
		UPDATE mail_messages SET status = 'failed', failure_code = ?, updated_at = ?
		FROM interrupted, mailboxes
		WHERE mail_messages.id = interrupted.id AND mailboxes.id = mail_messages.mailbox_id
		RETURNING mail_messages.*, COALESCE(mailboxes.organization_id, 0) AS organization_id`,
		string(lane), before.UTC(), limit, failureCode, time.Now().UTC()).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	messages := make([]*domain.MailMessage, 0, len(rows))
	for i := range rows {
		message := rows[i].toDomain()
		message.OrganizationID = rows[i].OrganizationID
		messages = append(messages, message)
	}
	return messages, nil
}

// CancelWaitingSend marks a waiting or scheduled message failed, never to be sent.
func (r *repository) CancelWaitingSend(ctx context.Context, id uint, failureCode string) error {
	if r.db == nil {
		return domain.ErrServiceUnavailable
	}
	return cancelWaitingSends(r.conn(ctx).Where("id = ?", id), failureCode)
}

// WakeDueSnoozedMessages wakes every default-placement (Inbox) message whose snooze window has
// elapsed by clearing snoozed_until and removing its read rows so it pops back into the Inbox as
// unread. Uses the partial index idx_mail_messages_snoozed_until so empty ticks touch zero heap
// pages.
func (r *repository) WakeDueSnoozedMessages(ctx context.Context, now time.Time) (int, error) {
	if r.db == nil {
		return 0, domain.ErrServiceUnavailable
	}
	at := now.UTC()
	var wokenIDs []uint
	err := r.conn(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Raw(`UPDATE mail_messages
			SET snoozed_until = NULL, updated_at = ?
			WHERE snoozed_until IS NOT NULL AND snoozed_until <= ? AND placement = ?
			RETURNING id`, at, at, string(domain.MailPlacementDefault)).Scan(&wokenIDs).Error; err != nil {
			return err
		}
		if len(wokenIDs) == 0 {
			return nil
		}
		return tx.Where("message_id IN ?", wokenIDs).Delete(&MailMessageReadPO{}).Error
	})
	if err != nil {
		return 0, err
	}
	return len(wokenIDs), nil
}
