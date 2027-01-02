package mailbox

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
)

// interruptSend makes a stored message look like its process died during the provider call.
func interruptSend(t *testing.T, repo *repository, messageID uint, attemptedAt time.Time) {
	t.Helper()
	err := repo.db.Model(&MailMessagePO{}).Where("id = ?", messageID).Updates(map[string]any{
		"status": string(domain.MailStatusQueued), "queued_reason": nil, "message_id": "", "send_attempted_at": attemptedAt,
	}).Error
	if err != nil {
		t.Fatalf("interrupt message %d: %v", messageID, err)
	}
}

// A direct send whose process died during the provider call ends as failed with an unknown
// outcome: it is never sent again, and a webhook reports it once.
func TestInterruptedDirectSendFailsWithUnknownOutcome(t *testing.T) {
	f := newQueueFixture(t)
	ctx := context.Background()
	if _, err := f.service.SetMailboxWebhooks(ctx, f.admin, f.team.ID, true); err != nil {
		t.Fatalf("SetMailboxWebhooks: %v", err)
	}
	input := SendInput{To: []string{"bob@example.com"}, Subject: "s", Text: "body", IdempotencyKey: "interrupted-1"}
	message, _, err := f.service.SendMessage(ctx, f.b, f.team.ID, input)
	if err != nil {
		t.Fatalf("SendMessage: %v", err)
	}
	repo := f.repo.(*repository)
	interruptSend(t, repo, message.ID, f.clock)
	sent, notified := len(f.transport.sent), len(f.notifier.sent)

	// The call may still be running.
	f.clock = f.clock.Add(interruptedSendAfter - time.Second)
	f.dispatch(t, 25)
	if stored := f.stored(t, message.ID); stored.Status != string(domain.MailStatusQueued) {
		t.Fatalf("status before the deadline = %s; want queued", stored.Status)
	}

	f.clock = f.clock.Add(2 * time.Second)
	f.dispatch(t, 25)
	f.dispatch(t, 25)
	if stored := f.stored(t, message.ID); stored.Status != string(domain.MailStatusFailed) || stored.FailureCode != failureUnknownOutcome {
		t.Fatalf("stored = %s, %q; want failed with an unknown outcome", stored.Status, stored.FailureCode)
	}
	if len(f.transport.sent) != sent {
		t.Fatal("an interrupted send reached the provider again")
	}
	if got := f.notifier.sent[notified:]; len(got) != 1 || got[0].Type != WebhookMailFailed ||
		got[0].Message.ID != message.ID || got[0].Reason != failureUnknownOutcome {
		t.Fatalf("notifications = %+v; want one %s", got, WebhookMailFailed)
	}
	if _, _, err := f.service.SendMessage(ctx, f.b, f.team.ID, input); !errors.Is(err, ErrMailDeliveryFailed) {
		t.Fatalf("replay = %v; want ErrMailDeliveryFailed", err)
	}
}

// The recovery leaves waiting messages and the other lane alone.
func TestInterruptedSendRecoveryKeepsToItsLane(t *testing.T) {
	f := newQueueFixture(t)
	repo := f.repo.(*repository)
	for range 4 {
		f.mustSend(t, "fill", false)
	}
	other := f.mustSend(t, "other lane", false)
	waiting := f.mustSend(t, "waiting", true)
	interruptSend(t, repo, other.ID, f.clock)
	if err := repo.db.Model(&MailMessagePO{}).Where("id = ?", other.ID).Update("send_lane", string(domain.SendLaneBroadcast)).Error; err != nil {
		t.Fatalf("set lane: %v", err)
	}
	if _, err := f.service.failInterruptedSends(context.Background(), domain.SendLanePersonal, f.clock.Add(time.Hour), 25); err != nil {
		t.Fatalf("failInterruptedSends: %v", err)
	}
	if stored := f.stored(t, other.ID); stored.Status != string(domain.MailStatusQueued) {
		t.Fatalf("broadcast message = %s; want left to the broadcast lane", stored.Status)
	}
	if stored := f.stored(t, waiting.ID); stored.QueuedReason == nil {
		t.Fatal("a waiting message was failed as interrupted")
	}
}

// A broadcast recipient whose worker died during the provider call no longer keeps the broadcast
// sending forever.
func TestInterruptedRecipientLetsTheBroadcastFinish(t *testing.T) {
	f := newBroadcastFixture(t, 100)
	ctx := context.Background()
	f.contacts(t, 2, "crash")
	broadcast := f.start(t, 0)
	if _, err := f.service.DispatchBroadcasts(ctx, 10); err != nil {
		t.Fatalf("DispatchBroadcasts: %v", err)
	}
	var message MailMessagePO
	if err := f.repo.db.Where("send_lane = ?", string(domain.SendLaneBroadcast)).First(&message).Error; err != nil {
		t.Fatalf("find broadcast message: %v", err)
	}
	interruptSend(t, f.repo, message.ID, f.now)
	if err := f.repo.db.Model(&MailBroadcastRecipientPO{}).Where("message_id = ?", message.ID).
		Updates(map[string]any{"status": string(domain.MailRecipientPending), "message_id": nil}).Error; err != nil {
		t.Fatalf("reset recipient: %v", err)
	}
	if err := f.repo.db.Model(&MailBroadcastPO{}).Where("id = ?", broadcast.ID).
		Updates(map[string]any{"status": string(domain.MailBroadcastSending), "finished_at": nil}).Error; err != nil {
		t.Fatalf("reset broadcast: %v", err)
	}

	dispatch := func() domain.MailBroadcastStatus {
		t.Helper()
		if _, err := f.service.DispatchBroadcasts(ctx, 10); err != nil {
			t.Fatalf("DispatchBroadcasts: %v", err)
		}
		stored, err := f.repo.FindBroadcastForWorker(ctx, broadcast.ID)
		if err != nil {
			t.Fatalf("FindBroadcastForWorker: %v", err)
		}
		return stored.Status
	}
	if status := dispatch(); status != domain.MailBroadcastSending {
		t.Fatalf("status while the call may still run = %s; want sending", status)
	}
	sent := len(f.transport.sent)
	f.now = f.now.Add(interruptedSendAfter + time.Second)
	if status := dispatch(); status != domain.MailBroadcastSent {
		t.Fatalf("status = %s; want sent", status)
	}
	if len(f.transport.sent) != sent {
		t.Fatal("the interrupted recipient was mailed again")
	}
	var recipient MailBroadcastRecipientPO
	if err := f.repo.db.Where("message_id = ?", message.ID).First(&recipient).Error; err != nil {
		t.Fatalf("find recipient: %v", err)
	}
	if recipient.Status != string(domain.MailRecipientFailed) || recipient.FailureCode != failureUnknownOutcome {
		t.Fatalf("recipient = %s, %q; want failed with an unknown outcome", recipient.Status, recipient.FailureCode)
	}
}

// What the owner scheduled or left waiting stops with their departure, not with the handover, and
// does not start again when they return.
func TestDepartureCancelsTheOwnersWaitingSends(t *testing.T) {
	f := newQueueFixture(t)
	ctx := context.Background()
	at := f.clock.Add(time.Hour)
	send := func(mailboxID uint) *domain.MailMessage {
		t.Helper()
		message, _, err := f.service.SendMessage(ctx, f.b, mailboxID,
			SendInput{To: []string{"bob@example.com"}, Subject: "later", Text: "body", ScheduledAt: &at})
		if err != nil || message.QueuedReason != domain.MailQueuedForSchedule {
			t.Fatalf("schedule = %+v, %v", message, err)
		}
		return message
	}
	personal, shared := send(f.personal.ID), send(f.team.ID)

	f.leave(t, f.b, f.clock.Add(time.Minute))
	if stored := f.stored(t, personal.ID); stored.Status != string(domain.MailStatusFailed) ||
		stored.FailureCode != failureSendCanceled || stored.QueuedReason != nil || stored.ScheduledAt != nil {
		t.Fatalf("personal = %s, %q, %v; want canceled by the departure", stored.Status, stored.FailureCode, stored.QueuedReason)
	}
	f.clock = at.Add(time.Minute)
	f.dispatch(t, 25)
	if got := len(f.transport.sent); got != 1 {
		t.Fatalf("sent %d messages; want only the shared mailbox's", got)
	}
	if stored := f.stored(t, shared.ID); stored.Status != string(domain.MailStatusSent) {
		t.Fatalf("shared = %s; want sent, the mailbox is the team's", stored.Status)
	}
}

// A message that still waits in a mailbox awaiting handover, from a departure recorded by an
// older version or a send racing it, is canceled instead of sent.
func TestWorkerCancelsWaitingSendsOfAMailboxAwaitingHandover(t *testing.T) {
	f := newQueueFixture(t)
	at := f.clock.Add(time.Hour)
	message, _, err := f.service.SendMessage(context.Background(), f.b, f.personal.ID,
		SendInput{To: []string{"bob@example.com"}, Subject: "later", Text: "body", ScheduledAt: &at})
	if err != nil {
		t.Fatalf("SendMessage: %v", err)
	}
	if err := f.repo.(*repository).db.Model(&MailboxPO{}).Where("id = ?", f.personal.ID).Update("owner_left_at", f.clock).Error; err != nil {
		t.Fatalf("set owner_left_at: %v", err)
	}
	f.clock = at.Add(time.Minute)
	f.dispatch(t, 25)
	if stored := f.stored(t, message.ID); len(f.transport.sent) != 0 || stored.FailureCode != failureSendCanceled {
		t.Fatalf("sent %d, code %q; want canceled", len(f.transport.sent), stored.FailureCode)
	}
}

// The daily cap of a shared-domain mailbox counts that mailbox, deleted messages included, and not
// what colleagues send from other mailboxes.
func TestCountMailboxOutboundSinceCountsOneMailbox(t *testing.T) {
	f := newQueueFixture(t)
	ctx := context.Background()
	repo := f.repo.(*repository)
	first := f.mustSend(t, "one", false)
	f.mustSend(t, "two", false)
	if _, _, err := f.service.SendMessage(ctx, f.b, f.personal.ID, SendInput{To: []string{"bob@example.com"}, Subject: "s", Text: "b"}); err != nil {
		t.Fatalf("SendMessage: %v", err)
	}
	if err := repo.DeleteMessage(ctx, f.team.ID, first.ID); err != nil {
		t.Fatalf("DeleteMessage: %v", err)
	}
	since := f.clock.Add(-sendLimitWindow)
	for mailboxID, want := range map[uint]int64{f.team.ID: 2, f.personal.ID: 1} {
		if got, err := repo.CountMailboxOutboundSince(ctx, mailboxID, domain.SendLanePersonal, since); err != nil || got != want {
			t.Fatalf("mailbox %d = %d, %v; want %d", mailboxID, got, err, want)
		}
	}
}
