package mailbox

import (
	"context"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
)

// mailBriefingStore loads recent non-trashed, unsealed messages across a bounded set of mailboxes
// for the executive briefing. Unit tests without PostgreSQL fall back to ListMessagesForOrganization.
type mailBriefingStore interface {
	ListBriefingMessages(ctx context.Context, organizationID uint, mailboxIDs []uint, membershipID uint, since time.Time, limit int) ([]*domain.MailMessage, error)
}

var _ mailBriefingStore = (*repository)(nil)

func (r *repository) ListBriefingMessages(
	ctx context.Context,
	organizationID uint,
	mailboxIDs []uint,
	membershipID uint,
	since time.Time,
	limit int,
) ([]*domain.MailMessage, error) {
	if len(mailboxIDs) == 0 || limit <= 0 {
		return []*domain.MailMessage{}, nil
	}
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	var pos []MailMessagePO
	err := r.conn(ctx).
		Joins("JOIN mailboxes ON mailboxes.id = mail_messages.mailbox_id AND mailboxes.deleted_at IS NULL").
		Where("mailboxes.organization_id = ? AND mail_messages.mailbox_id IN ?", organizationID, mailboxIDs).
		Where("mail_messages.placement <> ?", string(domain.MailPlacementTrash)).
		Where("mail_messages.snoozed_until IS NULL OR mail_messages.snoozed_until <= NOW()").
		Where("mailboxes.sealed_before IS NULL OR mail_messages.created_at >= mailboxes.sealed_before").
		Where("mail_messages.created_at >= ?", since.UTC()).
		Order("mail_messages.created_at DESC, mail_messages.id DESC").
		Limit(limit).
		Find(&pos).Error
	if err != nil {
		return nil, err
	}
	messages := make([]*domain.MailMessage, 0, len(pos))
	inboundIDs := make([]uint, 0, len(pos))
	for i := range pos {
		msg := pos[i].toDomain()
		if msg.Direction == domain.MailDirectionInbound {
			inboundIDs = append(inboundIDs, msg.ID)
		} else {
			msg.Read = true
		}
		messages = append(messages, msg)
	}
	if len(inboundIDs) > 0 && membershipID != 0 {
		readMap, readErr := r.ReadMessages(ctx, membershipID, inboundIDs)
		if readErr != nil {
			return nil, readErr
		}
		for _, msg := range messages {
			if msg.Direction == domain.MailDirectionInbound {
				msg.Read = readMap[msg.ID]
			}
		}
	}
	return messages, nil
}
