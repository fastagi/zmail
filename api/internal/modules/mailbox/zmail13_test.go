package mailbox

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
)

func TestZMAIL13RecipientFanOutCountsAgainstDailyQuotaPostgres(t *testing.T) {
	repo, _ := openRepository(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	ownerID := uint(800)
	viewer := viewerOf(8, ownerID, domain.OrganizationRoleOwner)
	box := &domain.Mailbox{
		OrganizationID: 8,
		CreatedBy:      ownerID,
		Address:        "sender@acme.example",
		DisplayName:    "Sender",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerID,
	}
	if err := repo.CreateMailbox(ctx, box, config.DefaultMailboxMaxPerOrganization); err != nil {
		t.Fatalf("CreateMailbox: %v", err)
	}

	transport := &fakeTransport{}
	svc := NewService(
		repo,
		&fakeMemberships{},
		nil,
		nil,
		nil,
		nil,
		nil,
		nil,
		nil,
		transport,
		&fakeNotifier{},
		Settings{
			Domain:         "mail.example",
			DailySendLimit: 20,
		},
		nil,
		ratelimit.NewMemoryStores(),
		nil,
		nil,
	)
	svc.now = func() time.Time { return now }

	makeRecipients := func(prefix string, n int) []string {
		out := make([]string, n)
		for i := 0; i < n; i++ {
			out[i] = fmt.Sprintf("%s%d@external.example", prefix, i)
		}
		return out
	}

	// 1. Send a 15-recipient message (10 To + 3 Cc + 2 Bcc). Must count as 15 against the 20/day quota.
	first, _, err := svc.SendMessage(ctx, viewer, box.ID, SendInput{
		To:      makeRecipients("to", 10),
		Cc:      makeRecipients("cc", 3),
		Bcc:     makeRecipients("bcc", 2),
		Subject: "Fan-out 15",
		Text:    "hello",
	})
	if err != nil {
		t.Fatalf("first send (15 rcpts): %v", err)
	}
	if first.Status != domain.MailStatusSent {
		t.Fatalf("first status = %s; want sent", first.Status)
	}
	used, err := repo.CountOutboundSince(ctx, 8, domain.SendLanePersonal, now.Add(-sendLimitWindow))
	if err != nil {
		t.Fatalf("CountOutboundSince: %v", err)
	}
	if used != 15 {
		t.Fatalf("CountOutboundSince after 15-rcpt send = %d; want 15", used)
	}

	// 2. Sending a 10-recipient message (15 + 10 = 25 > 20) must NOT deliver directly; it must queue.
	second, _, err := svc.SendMessage(ctx, viewer, box.ID, SendInput{
		To:      makeRecipients("batch2_", 10),
		Subject: "Fan-out 10",
		Text:    "hello",
	})
	if err != nil {
		t.Fatalf("second send (10 rcpts): %v", err)
	}
	if second.Status != domain.MailStatusQueued || second.QueuedReason != domain.MailQueuedForSendLimit {
		t.Fatalf("second = (%s, %s); want queued/send_limit", second.Status, second.QueuedReason)
	}
	if len(transport.sent) != 1 {
		t.Fatalf("transport deliveries = %d; want 1", len(transport.sent))
	}

	// 3. Deleting the 15-recipient message must preserve its 15-recipient count in mail_deleted_sends.
	if deleteMessageErr := repo.DeleteMessage(ctx, box.ID, first.ID); deleteMessageErr != nil {
		t.Fatalf("DeleteMessage: %v", deleteMessageErr)
	}
	usedAfterDelete, err := repo.CountOutboundSince(ctx, 8, domain.SendLanePersonal, now.Add(-sendLimitWindow))
	if err != nil {
		t.Fatalf("CountOutboundSince after delete: %v", err)
	}
	if usedAfterDelete != 15 {
		t.Fatalf("CountOutboundSince after deleting 15-rcpt send = %d; want 15", usedAfterDelete)
	}

	// 4. Waiting queue cap is recipient-weighted: 10 waiting + 15 new = 25 > 20 -> ErrMailSendLimitReached.
	if _, _, sendMessageErr := svc.SendMessage(ctx, viewer, box.ID, SendInput{
		To:      makeRecipients("batch3_", 15),
		Subject: "Over waiting cap",
		Text:    "hello",
	}); !errors.Is(sendMessageErr, ErrMailSendLimitReached) {
		t.Fatalf("send over recipient-weighted waiting cap = %v; want ErrMailSendLimitReached", sendMessageErr)
	}

	// 5. LeaseWaitingSends must not lease the 10-recipient waiting message when only 5 room remains.
	leased, err := repo.LeaseWaitingSends(ctx, 8, now, now.Add(queuedSendLease), now.Add(-sendLimitWindow), 20, 25)
	if err != nil {
		t.Fatalf("LeaseWaitingSends (room=5): %v", err)
	}
	if len(leased) != 0 {
		t.Fatalf("leased %d messages with only 5 room for a 10-rcpt message; want 0", len(leased))
	}

	// 6. Once the 24h window rolls past the 15-recipient send, room=20 -> the 10-recipient message leases.
	later := now.Add(sendLimitWindow + time.Minute)
	leased, err = repo.LeaseWaitingSends(ctx, 8, later, later.Add(queuedSendLease), later.Add(-sendLimitWindow), 20, 25)
	if err != nil {
		t.Fatalf("LeaseWaitingSends (room=20): %v", err)
	}
	if len(leased) != 1 || leased[0].ID != second.ID {
		t.Fatalf("leased = %+v; want [%d]", leased, second.ID)
	}
}

type slowCountingTransport struct {
	delay time.Duration
	count atomic.Int64
}

func (t *slowCountingTransport) Send(_ context.Context, _ mailtransport.Message) (mailtransport.Result, error) {
	if t.delay > 0 {
		time.Sleep(t.delay)
	}
	n := t.count.Add(1)
	return mailtransport.Result{
		MessageID: fmt.Sprintf("msg-%d", n),
		Provider:  config.MailboxProviderLog,
	}, nil
}

func TestZMAIL13ConcurrentSendTOCTOURacePostgres(t *testing.T) {
	repo, db := openRepository(t)
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db.DB(): %v", err)
	}
	// Raise pool size above OpenPostgres's default of 2 so goroutines genuinely contend in parallel.
	sqlDB.SetMaxOpenConns(20)
	sqlDB.SetMaxIdleConns(20)

	ctx := context.Background()
	now := time.Date(2026, 12, 2, 11, 0, 0, 0, time.UTC)

	ownerID := uint(801)
	viewer := viewerOf(9, ownerID, domain.OrganizationRoleOwner)
	box := &domain.Mailbox{
		OrganizationID: 9,
		CreatedBy:      ownerID,
		Address:        "race@acme.example",
		DisplayName:    "Race",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerID,
	}
	if err := repo.CreateMailbox(ctx, box, config.DefaultMailboxMaxPerOrganization); err != nil {
		t.Fatalf("CreateMailbox: %v", err)
	}

	transport := &slowCountingTransport{delay: 15 * time.Millisecond}
	svc := NewService(
		repo,
		&fakeMemberships{},
		nil,
		nil,
		nil,
		nil,
		nil,
		nil,
		nil,
		transport,
		&fakeNotifier{},
		Settings{
			Domain:         "mail.example",
			DailySendLimit: 5,
		},
		nil,
		ratelimit.NewMemoryStores(),
		nil,
		nil,
	)
	svc.now = func() time.Time { return now }

	const workers = 15
	start := make(chan struct{})
	var wg sync.WaitGroup
	var sentCount, queuedCount, rejectedCount atomic.Int64
	errs := make(chan error, workers)

	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-start
			msg, _, sendErr := svc.SendMessage(ctx, viewer, box.ID, SendInput{
				To:      []string{fmt.Sprintf("user%d@external.example", idx)},
				Subject: fmt.Sprintf("Race %d", idx),
				Text:    "hello",
			})
			switch {
			case errors.Is(sendErr, ErrMailSendLimitReached):
				rejectedCount.Add(1)
			case sendErr != nil:
				errs <- sendErr
			case msg.Status == domain.MailStatusSent:
				sentCount.Add(1)
			case msg.Status == domain.MailStatusQueued && msg.QueuedReason == domain.MailQueuedForSendLimit:
				queuedCount.Add(1)
			default:
				errs <- fmt.Errorf("unexpected outcome: status=%s reason=%s", msg.Status, msg.QueuedReason)
			}
		}(i)
	}
	close(start)
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("unexpected error during concurrent sends: %v", err)
	}

	if got := transport.count.Load(); got != 5 {
		t.Fatalf("transport deliveries = %d; want exactly 5 (daily limit)", got)
	}
	if got := sentCount.Load(); got != 5 {
		t.Fatalf("sentCount = %d; want 5", got)
	}
	if got := queuedCount.Load(); got != 5 {
		t.Fatalf("queuedCount = %d; want 5 (waiting queue cap)", got)
	}
	if got := rejectedCount.Load(); got != 5 {
		t.Fatalf("rejectedCount = %d; want 5", got)
	}
}

func TestZMAIL13DirectSendsRacingWithScheduledWorkerDispatchPostgres(t *testing.T) {
	repo, db := openRepository(t)
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db.DB(): %v", err)
	}
	sqlDB.SetMaxOpenConns(20)
	sqlDB.SetMaxIdleConns(20)

	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	var nowMu sync.RWMutex
	getNow := func() time.Time {
		nowMu.RLock()
		defer nowMu.RUnlock()
		return now
	}

	ownerID := uint(802)
	viewer := viewerOf(14, ownerID, domain.OrganizationRoleOwner)
	box := &domain.Mailbox{
		OrganizationID: 14,
		CreatedBy:      ownerID,
		Address:        "schedrace@acme.example",
		DisplayName:    "SchedRace",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerID,
	}
	if createMailboxErr := repo.CreateMailbox(ctx, box, config.DefaultMailboxMaxPerOrganization); createMailboxErr != nil {
		t.Fatalf("CreateMailbox: %v", createMailboxErr)
	}

	transport := &slowCountingTransport{delay: 25 * time.Millisecond}
	svc := NewService(
		repo,
		&fakeMemberships{},
		nil,
		nil,
		nil,
		nil,
		nil,
		nil,
		nil,
		transport,
		&fakeNotifier{},
		Settings{
			Domain:         "mail.example",
			DailySendLimit: 5,
		},
		nil,
		ratelimit.NewMemoryStores(),
		nil,
		nil,
	)
	svc.now = getNow

	// Schedule 5 messages (equal to DailySendLimit=5) due at T+2m.
	due := now.Add(2 * time.Minute)
	for i := 0; i < 5; i++ {
		if _, _, sendMessageErr2 := svc.SendMessage(ctx, viewer, box.ID, SendInput{
			To:          []string{fmt.Sprintf("sched%d@external.example", i)},
			Subject:     fmt.Sprintf("Scheduled %d", i),
			Text:        "hello",
			ScheduledAt: &due,
		}); sendMessageErr2 != nil {
			t.Fatalf("schedule #%d: %v", i, sendMessageErr2)
		}
	}

	// Advance clock to due+1s and race DispatchQueuedSends against 5 concurrent direct SendMessage calls.
	nowMu.Lock()
	now = due.Add(time.Second)
	nowMu.Unlock()

	var wg sync.WaitGroup
	errs := make(chan error, 10)
	wg.Add(1)
	go func() {
		defer wg.Done()
		if _, dispatchQueuedSendsErr := svc.DispatchQueuedSends(ctx, 25); dispatchQueuedSendsErr != nil {
			errs <- fmt.Errorf("DispatchQueuedSends: %w", dispatchQueuedSendsErr)
		}
	}()
	// Small stagger so DispatchQueuedSends leases m1..m5 and enters deliver(m1) while direct sends hit.
	time.Sleep(10 * time.Millisecond)
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, _, sendErr := svc.SendMessage(ctx, viewer, box.ID, SendInput{
				To:      []string{fmt.Sprintf("direct%d@external.example", idx)},
				Subject: fmt.Sprintf("Direct %d", idx),
				Text:    "hello",
			})
			if sendErr != nil && !errors.Is(sendErr, ErrMailSendLimitReached) {
				errs <- fmt.Errorf("direct #%d: %w", idx, sendErr)
			}
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}

	if got := transport.count.Load(); got != 5 {
		t.Fatalf("total transport deliveries = %d; want exactly 5 (must not overshoot daily limit across direct+worker)", got)
	}
	used, err := repo.CountOutboundSince(ctx, 14, domain.SendLanePersonal, getNow().Add(-sendLimitWindow))
	if err != nil {
		t.Fatalf("CountOutboundSince: %v", err)
	}
	if used != 5 {
		t.Fatalf("CountOutboundSince = %d; want 5", used)
	}
}
