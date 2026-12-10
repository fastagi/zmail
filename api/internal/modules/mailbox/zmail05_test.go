package mailbox

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
)

func TestZMAIL05ScheduledSendsEnforcePublicLimitsBurstFreezeAndQueueCaps(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)

	repo := newScheduleSnoozeRepo()
	transport := &fakeTransport{}
	svc := NewService(
		repo,
		&fakeMemberships{},
		repo,
		newFakeContacts(),
		&stubBroadcasts{},
		nil,
		nil,
		nil,
		nil,
		transport,
		&fakeNotifier{},
		Settings{
			Domain:                  "zmail.im",
			PublicDomains:           []string{"zmail.im"},
			CustomDomainsEnabled:    true,
			DailySendLimit:          200,
			PublicDailySendLimitNew: 4,
			PublicDailySendLimit:    10,
			PublicMaxRecipientsNew:  3,
			PublicMaxRecipients:     10,
		},
		nil,
		ratelimit.NewMemoryStores(),
		nil,
		nil,
	)
	svc.now = func() time.Time { return now }

	ownerID := uint(700)
	viewer := viewerOf(7, ownerID, domain.OrganizationRoleOwner)
	pubBox := &domain.Mailbox{
		OrganizationID: 7,
		CreatedBy:      ownerID,
		Address:        "alice@zmail.im",
		DisplayName:    "Alice",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerID,
		CreatedAt:      now.Add(-24 * time.Hour), // new public mailbox (<7d -> daily cap 4)
	}
	if err := repo.CreateMailbox(ctx, pubBox, config.DefaultMailboxMaxPerOrganization); err != nil {
		t.Fatalf("CreateMailbox: %v", err)
	}

	due := now.Add(2 * time.Minute)
	schedule := func(i int) error {
		_, _, err := svc.SendMessage(ctx, viewer, pubBox.ID, SendInput{
			To:          []string{fmt.Sprintf("rcpt%d@external.example", i)},
			Subject:     fmt.Sprintf("Scheduled %d", i),
			Text:        "hello",
			ScheduledAt: &due,
		})
		return err
	}

	// 1. Scheduled queue cap: new public mailbox with limit=4 can schedule at most 4 pending messages.
	for i := 1; i <= 4; i++ {
		if err := schedule(i); err != nil {
			t.Fatalf("schedule #%d: %v", i, err)
		}
	}
	if err := schedule(5); !errors.Is(err, ErrMailSendLimitReached) {
		t.Fatalf("schedule #5 (over queue cap) = %v; want ErrMailSendLimitReached", err)
	}

	// 2. Burst throttle on worker dispatch: advancing past scheduled_at must deliver at most 2/min.
	now = due.Add(time.Second)
	dispatched, err := svc.DispatchQueuedSends(ctx, 25)
	if err != nil {
		t.Fatalf("DispatchQueuedSends #1: %v", err)
	}
	if dispatched != 2 || len(transport.sent) != 2 {
		t.Fatalf("first tick dispatched=%d sent=%d; want 2, 2 (public burst limit)", dispatched, len(transport.sent))
	}

	// 3. Daily limit on worker dispatch: seed 2 more outbound attempts (total 4 == PublicDailySendLimitNew),
	// reset burst bucket, and confirm the remaining 2 scheduled messages are NOT delivered even though
	// org DailySendLimit is 200.
	svc.publicLimits = newPublicMailboxLimits(ratelimit.NewMemoryStores())
	for i := 0; i < 2; i++ {
		at := now
		if _, createMessageErr := repo.CreateMessage(ctx, &domain.MailMessage{
			MailboxID:       pubBox.ID,
			Direction:       domain.MailDirectionOutbound,
			Status:          domain.MailStatusSent,
			SendLane:        domain.SendLanePersonal,
			FromAddress:     pubBox.Address,
			To:              []string{"other@external.example"},
			SendAttemptedAt: &at,
			CreatedAt:       at,
		}); createMessageErr != nil {
			t.Fatalf("seed outbound %d: %v", i, createMessageErr)
		}
	}
	now = now.Add(10 * time.Minute)
	dispatched, err = svc.DispatchQueuedSends(ctx, 25)
	if err != nil {
		t.Fatalf("DispatchQueuedSends #2: %v", err)
	}
	if dispatched != 0 || len(transport.sent) != 2 {
		t.Fatalf("daily-limit tick dispatched=%d sent=%d; want 0, 2 (public daily cap 4)", dispatched, len(transport.sent))
	}

	// 4. Suspended organization cannot enqueue scheduled sends.
	repo.sendPolicies = map[uint]domain.OrganizationSendPolicy{
		7: {Suspended: true},
	}
	later := now.Add(5 * time.Minute)
	if _, _, err := svc.SendMessage(ctx, viewer, pubBox.ID, SendInput{
		To:          []string{"victim@external.example"},
		Subject:     "Suspended org",
		Text:        "hello",
		ScheduledAt: &later,
	}); !errors.Is(err, ErrMailSendLimitReached) {
		t.Fatalf("schedule in suspended org = %v; want ErrMailSendLimitReached", err)
	}
}

func TestZMAIL05PersistedFreezeAndAutoCircuitBreakerPostgres(t *testing.T) {
	repo, db := openRepository(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)

	// Ensure users table exists for listOperatorPublicMailboxes LEFT JOIN users.
	if err := db.Exec(`CREATE TABLE IF NOT EXISTS users (id bigserial PRIMARY KEY, email varchar(255) NOT NULL DEFAULT '')`).Error; err != nil {
		t.Fatalf("create users table: %v", err)
	}
	if err := db.Exec(`INSERT INTO users (id, email) VALUES (700, 'alice@acme.example'), (701, 'bob@acme.example') ON CONFLICT (id) DO NOTHING`).Error; err != nil {
		t.Fatalf("insert users: %v", err)
	}

	ownerA := uint(700)
	ownerB := uint(701)
	pubFrozen := &domain.Mailbox{
		OrganizationID: 7,
		CreatedBy:      ownerA,
		Address:        "alice@zmail.im",
		DisplayName:    "Alice",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerA,
	}
	pubAuto := &domain.Mailbox{
		OrganizationID: 7,
		CreatedBy:      ownerB,
		Address:        "bob@zmail.im",
		DisplayName:    "Bob",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerB,
	}
	customBox := &domain.Mailbox{
		OrganizationID: 7,
		CreatedBy:      ownerA,
		Address:        "team@acme.example",
		DisplayName:    "Team",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerA,
	}
	for _, mb := range []*domain.Mailbox{pubFrozen, pubAuto, customBox} {
		if err := repo.CreateMailbox(ctx, mb, config.DefaultMailboxMaxPerOrganization); err != nil {
			t.Fatalf("CreateMailbox(%s): %v", mb.Address, err)
		}
	}

	newSvc := func(r *repository, tr *fakeTransport) *service {
		s := NewService(
			r,
			&fakeMemberships{},
			nil,
			nil,
			nil,
			nil,
			nil,
			nil,
			nil,
			tr,
			&fakeNotifier{},
			Settings{
				Domain:                  "zmail.im",
				PublicDomains:           []string{"zmail.im"},
				CustomDomainsEnabled:    true,
				DailySendLimit:          200,
				PublicDailySendLimitNew: 10,
				PublicDailySendLimit:    30,
			},
			nil,
			ratelimit.NewMemoryStores(),
			nil,
			nil,
		)
		s.now = func() time.Time { return now }
		return s
	}

	viewerA := viewerOf(7, ownerA, domain.OrganizationRoleOwner)
	viewerB := viewerOf(7, ownerB, domain.OrganizationRoleOwner)
	apiSvc := newSvc(repo, &fakeTransport{})

	// Schedule one message on pubFrozen and one on customBox before freezing pubFrozen.
	due := now.Add(2 * time.Minute)
	if _, _, err := apiSvc.SendMessage(ctx, viewerA, pubFrozen.ID, SendInput{
		To:          []string{"target1@external.example"},
		Subject:     "Before freeze",
		Text:        "hello",
		ScheduledAt: &due,
	}); err != nil {
		t.Fatalf("schedule pubFrozen: %v", err)
	}
	if _, _, err := apiSvc.SendMessage(ctx, viewerA, customBox.ID, SendInput{
		To:          []string{"target2@external.example"},
		Subject:     "Custom box",
		Text:        "hello",
		ScheduledAt: &due,
	}); err != nil {
		t.Fatalf("schedule customBox: %v", err)
	}

	// Freeze pubFrozen through the operator HTTP handler (simulating API server).
	gin.SetMode(gin.TestMode)
	opHandler := NewOperatorMetricsHandler(repo, nil)
	opHandler.now = func() time.Time { return now }
	router := gin.New()
	router.POST("/v1/operator/public-mailboxes/:mailbox_id/freeze", opHandler.FreezePublicMailbox)
	router.POST("/v1/operator/public-mailboxes/:mailbox_id/unfreeze", opHandler.UnfreezePublicMailbox)

	req := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/v1/operator/public-mailboxes/%d/freeze", pubFrozen.ID), strings.NewReader(`{"reason":"spam_wave"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("freeze HTTP status = %d, body = %s", rec.Code, rec.Body.String())
	}

	// Wipe in-memory freeze map to simulate a separate worker process / API replica restart.
	publicFreezeMu.Lock()
	clear(publicFreezes)
	publicFreezeMu.Unlock()

	// Fresh repository & service (simulating separate mail:broadcast:work process).
	workerRepo := NewRepository(db)
	workerTransport := &fakeTransport{}
	workerSvc := newSvc(workerRepo, workerTransport)

	// 1. Scheduling a new message on the frozen mailbox must be rejected immediately.
	if _, _, err := workerSvc.SendMessage(ctx, viewerA, pubFrozen.ID, SendInput{
		To:          []string{"blocked@external.example"},
		Subject:     "After freeze",
		Text:        "hello",
		ScheduledAt: &due,
	}); !errors.Is(err, ErrMailSendLimitReached) {
		t.Fatalf("schedule on persisted frozen mailbox = %v; want ErrMailSendLimitReached", err)
	}

	// 2. Worker dispatch at due time must skip pubFrozen AND still deliver customBox (no head-of-line block).
	now = due.Add(time.Second)
	dispatched, err := workerSvc.DispatchQueuedSends(ctx, 25)
	if err != nil {
		t.Fatalf("DispatchQueuedSends: %v", err)
	}
	if dispatched != 1 || len(workerTransport.sent) != 1 || workerTransport.sent[0].FromAddress != customBox.Address {
		t.Fatalf("dispatched=%d sent=%+v; want only customBox", dispatched, workerTransport.sent)
	}

	// 3. Operator list endpoint query must succeed on real PostgreSQL (using mail_message_events)
	// and reflect persisted freeze status.
	rows, err := workerRepo.listOperatorPublicMailboxes(ctx, now.Add(-24*time.Hour), "")
	if err != nil {
		t.Fatalf("listOperatorPublicMailboxes: %v", err)
	}
	foundFrozen := false
	for _, row := range rows {
		if row.ID == pubFrozen.ID && row.Status == "frozen" && row.FreezeReason == "spam_wave" {
			foundFrozen = true
		}
	}
	if !foundFrozen {
		t.Fatalf("operator rows did not include persisted frozen mailbox: %+v", rows)
	}

	// 4. Automatic complaint circuit breaker: record 1 complaint event for pubAuto in mail_message_events.
	sentAt := now
	autoMsg := &domain.MailMessage{
		MailboxID:       pubAuto.ID,
		Direction:       domain.MailDirectionOutbound,
		Status:          domain.MailStatusSent,
		SendLane:        domain.SendLanePersonal,
		FromAddress:     pubAuto.Address,
		To:              []string{"complainer@external.example"},
		SendAttemptedAt: &sentAt,
		CreatedAt:       sentAt,
	}
	if _, err := workerRepo.CreateMessage(ctx, autoMsg); err != nil {
		t.Fatalf("CreateMessage autoMsg: %v", err)
	}
	if _, _, err := workerRepo.AddMessageEvents(ctx, autoMsg.ID, []domain.MailEvent{{
		MessageID:  autoMsg.ID,
		Type:       domain.MailEventComplained,
		Recipient:  "complainer@external.example",
		OccurredAt: now,
	}}); err != nil {
		t.Fatalf("AddMessageEvents: %v", err)
	}

	// Auto-tripped mailbox must be blocked on direct send AND scheduled enqueue.
	if _, _, err := workerSvc.SendMessage(ctx, viewerB, pubAuto.ID, SendInput{
		To:      []string{"next@external.example"},
		Subject: "Direct after complaint",
		Text:    "hello",
	}); !errors.Is(err, ErrMailSendLimitReached) {
		t.Fatalf("direct send on auto-frozen mailbox = %v; want ErrMailSendLimitReached", err)
	}
	nextDue := now.Add(2 * time.Minute)
	if _, _, err := workerSvc.SendMessage(ctx, viewerB, pubAuto.ID, SendInput{
		To:          []string{"next@external.example"},
		Subject:     "Scheduled after complaint",
		Text:        "hello",
		ScheduledAt: &nextDue,
	}); !errors.Is(err, ErrMailSendLimitReached) {
		t.Fatalf("scheduled send on auto-frozen mailbox = %v; want ErrMailSendLimitReached", err)
	}

	// Explicit operator unfreeze persists override and allows sending again.
	unfreezeReq := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/v1/operator/public-mailboxes/%d/unfreeze", pubAuto.ID), nil)
	unfreezeRec := httptest.NewRecorder()
	router.ServeHTTP(unfreezeRec, unfreezeReq)
	if unfreezeRec.Code != http.StatusOK {
		t.Fatalf("unfreeze HTTP status = %d, body = %s", unfreezeRec.Code, unfreezeRec.Body.String())
	}
	publicFreezeMu.Lock()
	clear(publicFreezes)
	publicFreezeMu.Unlock()

	if _, _, err := workerSvc.SendMessage(ctx, viewerB, pubAuto.ID, SendInput{
		To:      []string{"allowed@external.example"},
		Subject: "After unfreeze",
		Text:    "hello",
	}); err != nil {
		t.Fatalf("send after operator unfreeze = %v; want nil", err)
	}
}

func TestZMAIL05CircuitBreakerPersistsAfterDeletingComplainedMessagePostgres(t *testing.T) {
	repo, db := openRepository(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	if err := db.Exec(`CREATE TABLE IF NOT EXISTS users (id bigserial PRIMARY KEY, email varchar(255) NOT NULL DEFAULT '')`).Error; err != nil {
		t.Fatalf("create users table: %v", err)
	}
	if err := db.Exec(`INSERT INTO users (id, email) VALUES (710, 'del@acme.example') ON CONFLICT (id) DO NOTHING`).Error; err != nil {
		t.Fatalf("insert user: %v", err)
	}

	ownerID := uint(710)
	viewer := viewerOf(11, ownerID, domain.OrganizationRoleOwner)
	pub := &domain.Mailbox{
		OrganizationID: 11,
		CreatedBy:      ownerID,
		Address:        "deleter@zmail.im",
		DisplayName:    "Deleter",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerID,
	}
	if err := repo.CreateMailbox(ctx, pub, config.DefaultMailboxMaxPerOrganization); err != nil {
		t.Fatalf("CreateMailbox: %v", err)
	}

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
		&fakeTransport{},
		&fakeNotifier{},
		Settings{
			Domain:                  "zmail.im",
			PublicDomains:           []string{"zmail.im"},
			CustomDomainsEnabled:    true,
			DailySendLimit:          200,
			PublicDailySendLimitNew: 10,
			PublicDailySendLimit:    30,
		},
		nil,
		ratelimit.NewMemoryStores(),
		nil,
		nil,
	)
	svc.now = func() time.Time { return now }

	// Send a 2-recipient message, record a complaint on it, then permanently delete the message.
	sentMsg, _, err := svc.SendMessage(ctx, viewer, pub.ID, SendInput{
		To:      []string{"v1@external.example", "v2@external.example"},
		Subject: "Spam",
		Text:    "hello",
	})
	if err != nil {
		t.Fatalf("SendMessage: %v", err)
	}
	if _, _, addMessageEventsErr := repo.AddMessageEvents(ctx, sentMsg.ID, []domain.MailEvent{{
		MessageID:  sentMsg.ID,
		Type:       domain.MailEventComplained,
		Recipient:  "v1@external.example",
		OccurredAt: now,
	}}); addMessageEventsErr != nil {
		t.Fatalf("AddMessageEvents: %v", addMessageEventsErr)
	}
	if deleteMessageErr := repo.DeleteMessage(ctx, pub.ID, sentMsg.ID); deleteMessageErr != nil {
		t.Fatalf("DeleteMessage: %v", deleteMessageErr)
	}

	// Circuit breaker must remain tripped on direct and scheduled sends after deletion.
	if _, _, sendMessageErr := svc.SendMessage(ctx, viewer, pub.ID, SendInput{
		To:      []string{"v3@external.example"},
		Subject: "After delete",
		Text:    "hello",
	}); !errors.Is(sendMessageErr, ErrMailSendLimitReached) {
		t.Fatalf("direct send after deleting complained message = %v; want ErrMailSendLimitReached", sendMessageErr)
	}
	due := now.Add(2 * time.Minute)
	if _, _, sendMessageErr2 := svc.SendMessage(ctx, viewer, pub.ID, SendInput{
		To:          []string{"v4@external.example"},
		Subject:     "Scheduled after delete",
		Text:        "hello",
		ScheduledAt: &due,
	}); !errors.Is(sendMessageErr2, ErrMailSendLimitReached) {
		t.Fatalf("scheduled send after deleting complained message = %v; want ErrMailSendLimitReached", sendMessageErr2)
	}

	// Operator console must still show frozen, complaint_count=1, and daily_sent=2.
	rows, err := repo.listOperatorPublicMailboxes(ctx, now.Add(-24*time.Hour), "deleter@zmail.im")
	if err != nil {
		t.Fatalf("listOperatorPublicMailboxes: %v", err)
	}
	if len(rows) != 1 || rows[0].Status != "frozen" || rows[0].ComplaintCount != 1 || rows[0].DailySent != 2 {
		t.Fatalf("operator row after delete = %+v; want frozen, complaint_count=1, daily_sent=2", rows)
	}
}

func TestZMAIL05UnfreezeClearsPriorIncidentButRetripsOnNewAbusePostgres(t *testing.T) {
	repo, db := openRepository(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	if err := db.Exec(`CREATE TABLE IF NOT EXISTS users (id bigserial PRIMARY KEY, email varchar(255) NOT NULL DEFAULT '')`).Error; err != nil {
		t.Fatalf("create users table: %v", err)
	}
	if err := db.Exec(`INSERT INTO users (id, email) VALUES (711, 'retrip@acme.example') ON CONFLICT (id) DO NOTHING`).Error; err != nil {
		t.Fatalf("insert user: %v", err)
	}

	ownerID := uint(711)
	viewer := viewerOf(12, ownerID, domain.OrganizationRoleOwner)
	pub := &domain.Mailbox{
		OrganizationID: 12,
		CreatedBy:      ownerID,
		Address:        "retrip@zmail.im",
		DisplayName:    "Retrip",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerID,
	}
	if err := repo.CreateMailbox(ctx, pub, config.DefaultMailboxMaxPerOrganization); err != nil {
		t.Fatalf("CreateMailbox: %v", err)
	}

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
		&fakeTransport{},
		&fakeNotifier{},
		Settings{
			Domain:                  "zmail.im",
			PublicDomains:           []string{"zmail.im"},
			CustomDomainsEnabled:    true,
			DailySendLimit:          200,
			PublicDailySendLimitNew: 10,
			PublicDailySendLimit:    30,
		},
		nil,
		ratelimit.NewMemoryStores(),
		nil,
		nil,
	)
	svc.now = func() time.Time { return now }

	// Incident 1 at T0: complaint trips circuit breaker.
	msg1, _, err := svc.SendMessage(ctx, viewer, pub.ID, SendInput{
		To:      []string{"a@external.example"},
		Subject: "First",
		Text:    "hello",
	})
	if err != nil {
		t.Fatalf("msg1: %v", err)
	}
	if _, _, addMessageEventsErr2 := repo.AddMessageEvents(ctx, msg1.ID, []domain.MailEvent{{
		MessageID:  msg1.ID,
		Type:       domain.MailEventComplained,
		Recipient:  "a@external.example",
		OccurredAt: now,
	}}); addMessageEventsErr2 != nil {
		t.Fatalf("AddMessageEvents #1: %v", addMessageEventsErr2)
	}

	// Operator unfreezes at T1 = T0 + 1m.
	now = now.Add(time.Minute)
	if setPublicMailboxFreezeErr := repo.setPublicMailboxFreeze(ctx, pub.ID, false, "", now); setPublicMailboxFreezeErr != nil {
		t.Fatalf("setPublicMailboxFreeze(unfreeze): %v", setPublicMailboxFreezeErr)
	}
	svc.publicLimits = newPublicMailboxLimits(ratelimit.NewMemoryStores())

	// Sending succeeds right after unfreeze.
	msg2, _, err := svc.SendMessage(ctx, viewer, pub.ID, SendInput{
		To:      []string{"b@external.example"},
		Subject: "Second",
		Text:    "hello",
	})
	if err != nil {
		t.Fatalf("msg2 after unfreeze: %v", err)
	}

	// Incident 2 at T2 = T1 + 1m: a NEW complaint arrives after unfreeze and MUST re-trip the breaker.
	now = now.Add(time.Minute)
	if _, _, addMessageEventsErr3 := repo.AddMessageEvents(ctx, msg2.ID, []domain.MailEvent{{
		MessageID:  msg2.ID,
		Type:       domain.MailEventComplained,
		Recipient:  "b@external.example",
		OccurredAt: now,
	}}); addMessageEventsErr3 != nil {
		t.Fatalf("AddMessageEvents #2: %v", addMessageEventsErr3)
	}

	if _, _, sendMessageErr3 := svc.SendMessage(ctx, viewer, pub.ID, SendInput{
		To:      []string{"c@external.example"},
		Subject: "Third",
		Text:    "hello",
	}); !errors.Is(sendMessageErr3, ErrMailSendLimitReached) {
		t.Fatalf("send after post-unfreeze complaint = %v; want ErrMailSendLimitReached", sendMessageErr3)
	}

	rows, err := repo.listOperatorPublicMailboxes(ctx, now.Add(-24*time.Hour), "retrip@zmail.im")
	if err != nil {
		t.Fatalf("listOperatorPublicMailboxes: %v", err)
	}
	if len(rows) != 1 || rows[0].Status != "frozen" || rows[0].ComplaintCount != 1 {
		t.Fatalf("operator row after post-unfreeze complaint = %+v; want frozen, complaint_count=1", rows)
	}
}

func TestZMAIL05PublicMailboxNeverQueuesSendLimitAndDeferBacksOffSendLimitPostgres(t *testing.T) {
	repo, _ := openRepository(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	ownerID := uint(712)
	viewer := viewerOf(13, ownerID, domain.OrganizationRoleOwner)
	pub := &domain.Mailbox{
		OrganizationID: 13,
		CreatedBy:      ownerID,
		Address:        "public@zmail.im",
		DisplayName:    "Public",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerID,
	}
	custom := &domain.Mailbox{
		OrganizationID: 13,
		CreatedBy:      ownerID,
		Address:        "team@acme.example",
		DisplayName:    "Team",
		Type:           domain.MailboxTypePersonal,
		Origin:         domain.MailboxOriginZmail,
		OwnerUserID:    &ownerID,
	}
	for _, mb := range []*domain.Mailbox{pub, custom} {
		if err := repo.CreateMailbox(ctx, mb, config.DefaultMailboxMaxPerOrganization); err != nil {
			t.Fatalf("CreateMailbox(%s): %v", mb.Address, err)
		}
	}

	// Seed 1 waiting send_limit message on custom mailbox while sent=0 in current 24h window.
	waiting := &domain.MailMessage{
		MailboxID:      custom.ID,
		Direction:      domain.MailDirectionOutbound,
		Status:         domain.MailStatusQueued,
		QueuedReason:   domain.MailQueuedForSendLimit,
		SendLane:       domain.SendLanePersonal,
		FromAddress:    custom.Address,
		To:             []string{"wait@external.example"},
		RecipientCount: 1,
		Subject:        "Waiting",
		TextBody:       "body",
		CreatedAt:      now.Add(-time.Minute),
	}
	if _, err := repo.CreateMessage(ctx, waiting); err != nil {
		t.Fatalf("CreateMessage waiting: %v", err)
	}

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
		&fakeTransport{},
		&fakeNotifier{},
		Settings{
			Domain:                  "zmail.im",
			PublicDomains:           []string{"zmail.im"},
			CustomDomainsEnabled:    true,
			DailySendLimit:          200,
			PublicDailySendLimitNew: 10,
			PublicDailySendLimit:    30,
		},
		nil,
		ratelimit.NewMemoryStores(),
		nil,
		nil,
	)
	svc.now = func() time.Time { return now }

	// Public mailbox must NOT queue as queued_reason='send_limit' behind org waiting sends.
	if msg, _, err := svc.SendMessage(ctx, viewer, pub.ID, SendInput{
		To:      []string{"dest@external.example"},
		Subject: "Should reject",
		Text:    "hello",
	}); !errors.Is(err, ErrMailSendLimitReached) {
		t.Fatalf("public send behind org waiting sends = (%+v, %v); want ErrMailSendLimitReached", msg, err)
	}

	// DeferWaitingSend on a send_limit row must enforce backoff via send_lease_until.
	deferUntil := now.Add(5 * time.Minute)
	if err := repo.DeferWaitingSend(ctx, waiting.ID, deferUntil); err != nil {
		t.Fatalf("DeferWaitingSend: %v", err)
	}
	leasedNow, err := repo.LeaseWaitingSends(ctx, 13, now, now.Add(queuedSendLease), now.Add(-sendLimitWindow), 200, 10)
	if err != nil {
		t.Fatalf("LeaseWaitingSends(now): %v", err)
	}
	if len(leasedNow) != 0 {
		t.Fatalf("leased %d send_limit rows before deferUntil; want 0", len(leasedNow))
	}
	leasedLater, err := repo.LeaseWaitingSends(ctx, 13, deferUntil.Add(time.Second), deferUntil.Add(queuedSendLease), deferUntil.Add(-sendLimitWindow), 200, 10)
	if err != nil {
		t.Fatalf("LeaseWaitingSends(later): %v", err)
	}
	if len(leasedLater) != 1 || leasedLater[0].ID != waiting.ID {
		t.Fatalf("leased after deferUntil = %+v; want [%d]", leasedLater, waiting.ID)
	}
}
