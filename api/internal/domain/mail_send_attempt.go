package domain

import (
	"context"
	"time"
)

// MailSendAttemptRepository reads and settles the provider calls started for outbound messages.
type MailSendAttemptRepository interface {
	// CountMailboxOutboundSince counts one mailbox's recipient attempts in one lane since the given
	// time, failed ones and those of messages deleted since included.
	CountMailboxOutboundSince(ctx context.Context, mailboxID uint, lane SendLane, since time.Time) (int64, error)
	// FailInterruptedSends fails, with the given code, up to limit messages of one lane whose
	// attempt started before the given time and never recorded an outcome, and returns them with
	// their organization.
	FailInterruptedSends(ctx context.Context, lane SendLane, before time.Time, failureCode string, limit int) ([]*MailMessage, error)
}
