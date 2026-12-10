package domain

import (
	"context"
	"time"
)

// MailBroadcastStatus is the state of a broadcast.
type MailBroadcastStatus string

const (
	// MailBroadcastDraft broadcasts can be edited and have no recipients yet.
	MailBroadcastDraft MailBroadcastStatus = "draft"
	// MailBroadcastScheduled broadcasts have their recipients and wait for scheduled_at.
	MailBroadcastScheduled MailBroadcastStatus = "scheduled"
	// MailBroadcastSending broadcasts are being sent by the worker.
	MailBroadcastSending MailBroadcastStatus = "sending"
	// MailBroadcastPaused broadcasts keep their pending recipients but send nothing: the test wave
	// is waiting, the health check stopped them, or an owner paused them. StopReason says which.
	MailBroadcastPaused MailBroadcastStatus = "paused"
	// MailBroadcastSent broadcasts have no pending recipient left.
	MailBroadcastSent MailBroadcastStatus = "sent"
	// MailBroadcastCanceled broadcasts were stopped; recipients not yet sent were not sent.
	MailBroadcastCanceled MailBroadcastStatus = "canceled"
)

// MailRecipientStatus is the state of one recipient of a broadcast.
type MailRecipientStatus string

const (
	MailRecipientPending  MailRecipientStatus = "pending"
	MailRecipientSent     MailRecipientStatus = "sent"
	MailRecipientFailed   MailRecipientStatus = "failed"
	MailRecipientSkipped  MailRecipientStatus = "skipped"
	MailRecipientCanceled MailRecipientStatus = "canceled"
)

// MailBroadcastCounts counts the recipients of a broadcast by status.
type MailBroadcastCounts struct {
	Total    int
	Pending  int
	Sent     int
	Failed   int
	Skipped  int
	Canceled int
	// Bounced and Complained count sent recipients whose message later bounced or was reported
	// as spam; they drive the automatic pause.
	Bounced    int
	Complained int
}

// MailBroadcast sends one template from one mailbox to the subscribed contacts of one list.
type MailBroadcast struct {
	ID             uint
	OrganizationID uint
	Name           string
	MailboxID      uint
	TemplateID     uint
	ListID         uint
	// UnsubscribeLabel is the text of the unsubscribe link added when the template has none.
	UnsubscribeLabel string
	// Variables are template values shared by every recipient. A contact's properties and its
	// email, first_name, and last_name override them.
	Variables map[string]string
	Status    MailBroadcastStatus
	// Subject, HTMLBody, and TextBody are the template as it was when sending started.
	Subject     string
	HTMLBody    string
	TextBody    string
	ScheduledAt *time.Time
	StartedAt   *time.Time
	FinishedAt  *time.Time
	// StopReason is a short code when the worker paused or stopped, such as send_limit_reached.
	StopReason string
	// TestPercent of the recipients, picked at random, form a test wave sent first; 0 sends to
	// everyone at once. TestWaitMinutes is how long the rest waits after the test wave.
	TestPercent     int
	TestWaitMinutes int
	// CurrentWave is the last wave the worker may send: 1 during the test wave, then 2.
	CurrentWave int
	// ResumeAt is when a paused test wave is checked and the rest continues.
	ResumeAt *time.Time
	// SafetyOverride is set when an owner resumed a broadcast the health check paused; it is not
	// paused automatically again.
	SafetyOverride bool
	Counts         MailBroadcastCounts
	CreatedBy      uint
	// StartedBy is who sent or scheduled the broadcast; notices about its outcome go to them.
	StartedBy uint
	CreatedAt time.Time
	UpdatedAt time.Time
}

// MailBroadcastProgress is how fast a running broadcast sends and when it should end. Every
// time is an estimate from data the API holds when it answers.
type MailBroadcastProgress struct {
	// RatePerMinute is the recipients finished per minute over the last RateWindow; nil when none
	// finished in it, so there is no rate to measure.
	RatePerMinute *float64
	RateWindow    time.Duration
	// EstimatedFinishAt is when the last pending recipient should be finished; nil when it cannot
	// be told, such as while the broadcast is paused or before it has a rate.
	EstimatedFinishAt *time.Time
	// SendLimitPauses tells whether the organization's 24-hour broadcast limit will hold the
	// broadcast, or holds it now, before every pending recipient is sent.
	SendLimitPauses bool
	// SendLimitResumesAt is when the limit has room again for a broadcast it holds or will hold.
	SendLimitResumesAt *time.Time
	ComputedAt         time.Time
}

// MailBroadcastNoticeDue is a broadcast whose state changed since its starter was last told.
type MailBroadcastNoticeDue struct {
	Broadcast *MailBroadcast
	// State is what the broadcast is now, in notice terms: sent, failed, bounce_rate_high,
	// complaint_rate_high, send_limit_reached, or empty for a state that needs no notice.
	State string
	// NoticedState and NoticeCount are the last state its starter was told about and how many
	// notices it had.
	NoticedState string
	NoticeCount  int
}

// MailBroadcastRecipient is one contact of a broadcast, fixed when sending starts.
type MailBroadcastRecipient struct {
	ID          uint
	BroadcastID uint
	ContactID   uint
	Email       string
	Status      MailRecipientStatus
	// MessageID is the stored message once it was sent or failed.
	MessageID   uint
	FailureCode string
	// LastEvent summarizes the delivery events of the recipient's message; empty when none arrived.
	LastEvent MailEventType
	// ContactStatus is the contact's current status, empty once the contact is deleted.
	ContactStatus MailContactStatus
	UpdatedAt     time.Time
}

// MailBroadcastRepository stores broadcasts and their recipients. Every member call is scoped
// to an organization; the worker calls are not.
type MailBroadcastRepository interface {
	// ListBroadcasts lists the broadcasts sent from the given mailboxes. No mailbox ids list nothing.
	ListBroadcasts(ctx context.Context, organizationID uint, mailboxIDs []uint, page, perPage int) ([]*MailBroadcast, int64, error)
	FindBroadcast(ctx context.Context, organizationID, id uint) (*MailBroadcast, error)
	CreateBroadcast(ctx context.Context, broadcast *MailBroadcast) error
	// UpdateDraft replaces the editable fields of a draft broadcast.
	UpdateDraft(ctx context.Context, broadcast *MailBroadcast) error
	DeleteBroadcast(ctx context.Context, organizationID, id uint) error
	// StartBroadcast moves a draft to scheduled or sending, stores the template snapshot, and adds
	// one recipient per subscribed contact of the list. It returns the number of recipients.
	StartBroadcast(ctx context.Context, broadcast *MailBroadcast) (int, error)
	// CancelBroadcast stops a scheduled or sending broadcast; pending recipients become canceled.
	CancelBroadcast(ctx context.Context, organizationID, id uint) error
	ListRecipients(ctx context.Context, organizationID, broadcastID uint, status MailRecipientStatus, page, perPage int) ([]*MailBroadcastRecipient, int64, error)

	// PromoteScheduled moves scheduled broadcasts whose time has come to sending.
	PromoteScheduled(ctx context.Context, now time.Time) error
	// LeasePending claims up to limit pending recipients of sending broadcasts until leaseUntil.
	LeasePending(ctx context.Context, now, leaseUntil time.Time, limit int) ([]*MailBroadcastRecipient, error)
	// FindBroadcastForWorker loads a broadcast without an organization scope.
	FindBroadcastForWorker(ctx context.Context, id uint) (*MailBroadcast, error)
	// FinishRecipient records the outcome of one recipient.
	FinishRecipient(ctx context.Context, id uint, status MailRecipientStatus, messageID uint, failureCode string) error
	// ReleaseRecipient returns a leased recipient to pending.
	ReleaseRecipient(ctx context.Context, id uint) error
	// SetStopReason records why the worker paused a broadcast; empty clears it.
	SetStopReason(ctx context.Context, id uint, reason string) error
	// CountWaitingBroadcastRecipients counts the organization's pending recipients of broadcasts
	// the worker paused because the broadcast lane was full.
	CountWaitingBroadcastRecipients(ctx context.Context, organizationID uint, stopReason string) (int64, error)
	// PauseBroadcast moves a sending broadcast, or a scheduled one when organizationID is not 0,
	// to paused with the reason. organizationID 0 is the worker.
	PauseBroadcast(ctx context.Context, organizationID, id uint, reason string) error
	// ResumeBroadcast moves a paused broadcast back to sending: it opens wave 2 when the test wave
	// was waiting, and sets the safety override when the health check had paused it. A test wave
	// the owner paused after it was done goes back to waiting for its window instead; now starts a
	// window it did not have yet.
	ResumeBroadcast(ctx context.Context, organizationID, id uint, override bool, now time.Time) error
	// CompleteTestWaves pauses sending broadcasts whose test wave is done until its wait is over.
	CompleteTestWaves(ctx context.Context, now time.Time) error
	// ListActiveBroadcasts lists sending broadcasts and paused ones waiting after their test wave,
	// with counts, for the health check.
	ListActiveBroadcasts(ctx context.Context, limit int) ([]*MailBroadcast, error)
	// FinishBroadcasts ends sending broadcasts without pending recipients: sent, or canceled with
	// stop reason allFailedReason when recipients failed and none was sent.
	FinishBroadcasts(ctx context.Context, now time.Time, allFailedReason string) (int, error)
	// ListPropertyNames lists the property names held by any subscribed contact of the list.
	ListPropertyNames(ctx context.Context, organizationID, listID uint) ([]string, error)

	// FindContactForBroadcast loads a contact by id within an organization, without its lists.
	FindContactForBroadcast(ctx context.Context, organizationID, id uint) (*MailContact, error)
	// SetContactStatus changes the status of a contact; reason is stored with it.
	SetContactStatus(ctx context.Context, organizationID, id uint, status MailContactStatus, reason string) error
	// SuppressContactForMessage marks the contact a broadcast message went to as suppressed,
	// unless it already is. It does nothing for a message that was not part of a broadcast.
	SuppressContactForMessage(ctx context.Context, messageID uint, reason string) error

	// CountRecipientsFinishedSince counts the broadcast's recipients that were sent, failed, or
	// skipped since the given time.
	CountRecipientsFinishedSince(ctx context.Context, broadcastID uint, since time.Time) (int64, error)
	// NthBroadcastAttemptSince returns the n-th (0-based) oldest broadcast-lane send attempt of the
	// organization since the given time, deleted messages included, or nil when there are fewer.
	NthBroadcastAttemptSince(ctx context.Context, organizationID uint, since time.Time, n int64) (*time.Time, error)
	// ListBroadcastNoticesDue lists, oldest first, broadcasts whose notice state differs from their
	// current state, leaving out those that finished before finishedSince.
	ListBroadcastNoticesDue(ctx context.Context, finishedSince time.Time, limit int) ([]*MailBroadcastNoticeDue, error)
	// MarkBroadcastNoticed records that the broadcast's starter was told about state, when its
	// notice state is still from. It reports whether this call recorded it.
	MarkBroadcastNoticed(ctx context.Context, id uint, from, state string, count int) (bool, error)
}
