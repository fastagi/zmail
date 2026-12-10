package mailbox

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
)

const (
	// DefaultBriefingWindowHours is the default lookback window for GET /v1/mail-briefing.
	DefaultBriefingWindowHours = 24
	// MaxBriefingWindowHours caps GET /v1/mail-briefing lookback at 7 days.
	MaxBriefingWindowHours = 168

	briefingScanLimit         = 500
	briefingSectionLimit      = 25
	sharedOverdueThreshold    = 4 * time.Hour
	briefingAIHeadlineTimeout = 8 * time.Second
)

// BriefingService builds the Chief-of-Staff executive briefing across the viewer's readable mailboxes.
type BriefingService interface {
	GetMailBriefing(ctx context.Context, viewer domain.OrganizationContext, windowHours int) (MailBriefing, error)
}

// MailBriefing is the executive summary returned by GET /v1/mail-briefing.
type MailBriefing struct {
	WindowHours         int                       `json:"window_hours"`
	GeneratedAt         time.Time                 `json:"generated_at"`
	Headline            string                    `json:"headline"`
	AIPowered           bool                      `json:"ai_powered"`
	Stats               MailBriefingStats         `json:"stats"`
	ActionRequired      []MailBriefingActionItem  `json:"action_required"`
	BillsAndAlerts      []MailBriefingBillItem    `json:"bills_and_alerts"`
	SharedMailboxHealth []SharedMailboxHealthItem `json:"shared_mailbox_health"`
}

// MailBriefingStats aggregates top-line briefing counters.
type MailBriefingStats struct {
	UnreadTotal         int `json:"unread_total"`
	ActionRequiredCount int `json:"action_required_count"`
	BillsAndAlertsCount int `json:"bills_and_alerts_count"`
	OverdueSharedCount  int `json:"overdue_shared_count"`
	NoiseFilteredCount  int `json:"noise_filtered_count"`
}

// MailBriefingActionItem describes one unread inbound message needing follow-up or a deadline.
type MailBriefingActionItem struct {
	MailboxID      uint       `json:"mailbox_id"`
	MailboxAddress string     `json:"mailbox_address"`
	MessageID      uint       `json:"message_id"`
	ThreadID       uint       `json:"thread_id"`
	From           string     `json:"from"`
	Subject        string     `json:"subject"`
	Summary        string     `json:"summary"`
	Category       string     `json:"category"`
	DueAt          *time.Time `json:"due_at"`
	ReceivedAt     time.Time  `json:"received_at"`
}

// MailBriefingBillItem describes one billing or operational alert email.
type MailBriefingBillItem struct {
	MailboxID      uint      `json:"mailbox_id"`
	MailboxAddress string    `json:"mailbox_address"`
	MessageID      uint      `json:"message_id"`
	ThreadID       uint      `json:"thread_id"`
	From           string    `json:"from"`
	Subject        string    `json:"subject"`
	Summary        string    `json:"summary"`
	Kind           string    `json:"kind"`
	ReceivedAt     time.Time `json:"received_at"`
}

// SharedMailboxHealthItem tracks SLA responsiveness for one shared mailbox accessible to the viewer.
type SharedMailboxHealthItem struct {
	MailboxID                uint   `json:"mailbox_id"`
	MailboxAddress           string `json:"mailbox_address"`
	DisplayName              string `json:"display_name"`
	InboundCount             int    `json:"inbound_count"`
	RepliedCount             int    `json:"replied_count"`
	OverdueCount             int    `json:"overdue_count"`
	OldestUnrepliedSubject   string `json:"oldest_unreplied_subject"`
	OldestUnrepliedMessageID uint   `json:"oldest_unreplied_message_id"`
	OldestUnrepliedMinutes   int    `json:"oldest_unreplied_minutes"`
}

func (s *service) GetMailBriefing(ctx context.Context, viewer domain.OrganizationContext, windowHours int) (MailBriefing, error) {
	if err := s.takeBriefingRate(ctx, viewer); err != nil {
		return MailBriefing{}, err
	}
	return s.buildMailBriefing(ctx, viewer, windowHours, nil, true)
}

func (s *service) buildMailBriefing(
	ctx context.Context,
	viewer domain.OrganizationContext,
	windowHours int,
	mailboxID *uint,
	enrichAI bool,
) (MailBriefing, error) {
	if windowHours == 0 {
		windowHours = DefaultBriefingWindowHours
	}
	if windowHours < 1 || windowHours > MaxBriefingWindowHours {
		invalid := &ValidationError{}
		invalid.add("window_hours", fmt.Sprintf("must be between 1 and %d", MaxBriefingWindowHours))
		return MailBriefing{}, invalid
	}

	now := s.now().UTC()
	since := now.Add(-time.Duration(windowHours) * time.Hour)
	result := MailBriefing{
		WindowHours:         windowHours,
		GeneratedAt:         now,
		ActionRequired:      []MailBriefingActionItem{},
		BillsAndAlerts:      []MailBriefingBillItem{},
		SharedMailboxHealth: []SharedMailboxHealthItem{},
	}

	var readable map[uint]*domain.Mailbox
	var mailboxIDs []uint
	var err error
	if mailboxID != nil {
		mb, authErr := s.authorizeMailbox(ctx, viewer, *mailboxID, canView)
		if authErr != nil {
			return MailBriefing{}, authErr
		}
		readable = map[uint]*domain.Mailbox{mb.ID: mb}
		mailboxIDs = []uint{mb.ID}
	} else {
		readable, mailboxIDs, err = s.readableMailboxesForViewer(ctx, viewer)
		if err != nil {
			return MailBriefing{}, err
		}
	}
	if len(mailboxIDs) == 0 {
		result.Headline = deterministicBriefingHeadline(result.Stats, windowHours)
		return result, nil
	}

	messages, err := s.loadBriefingWindowMessages(ctx, viewer, mailboxIDs, since)
	if err != nil {
		return MailBriefing{}, err
	}

	inboundIDs := make([]uint, 0, len(messages))
	for _, msg := range messages {
		if msg.Direction == domain.MailDirectionInbound {
			inboundIDs = append(inboundIDs, msg.ID)
		}
	}
	triageByMsg := map[uint]*domain.MailTriage{}
	if s.triage != nil && len(inboundIDs) > 0 {
		if on, onErr := s.triageOn(ctx, viewer.OrganizationID); onErr == nil && on {
			if loaded, triageErr := s.triage.ListTriage(ctx, inboundIDs); triageErr == nil {
				triageByMsg = loaded
			}
		}
	}

	byMailbox := make(map[uint][]*domain.MailMessage, len(mailboxIDs))
	for _, msg := range messages {
		mb := readable[msg.MailboxID]
		if mb == nil {
			continue
		}
		byMailbox[mb.ID] = append(byMailbox[mb.ID], msg)
		if msg.Direction != domain.MailDirectionInbound {
			continue
		}
		inInbox := msg.Placement == "" || msg.Placement == domain.MailPlacementDefault
		if inInbox && !msg.Read {
			result.Stats.UnreadTotal++
		}

		masked := maskMessageSecrets(msg)
		from := formatMaskedSender(msg)
		subject := strings.TrimSpace(masked.Subject)
		if subject == "" {
			subject = "(\u65e0\u4e3b\u9898)"
		}
		plainBody, _ := maskedPlainBody(masked)
		snippet := inboxSnippet(plainBody)
		threadID := msg.ThreadID
		if threadID == 0 {
			threadID = msg.ID
		}

		triageRow := triageByMsg[msg.ID]
		matchedAction := false
		if inInbox && !msg.Read {
			if actionCat, summary, dueAt, ok := classifyBriefingAction(subject, plainBody, snippet, triageRow, now); ok {
				matchedAction = true
				result.Stats.ActionRequiredCount++
				if len(result.ActionRequired) < briefingSectionLimit {
					result.ActionRequired = append(result.ActionRequired, MailBriefingActionItem{
						MailboxID:      mb.ID,
						MailboxAddress: mb.Address,
						MessageID:      msg.ID,
						ThreadID:       threadID,
						From:           from,
						Subject:        subject,
						Summary:        summary,
						Category:       actionCat,
						DueAt:          dueAt,
						ReceivedAt:     msg.CreatedAt.UTC(),
					})
				}
			}
		}

		matchedBill := false
		if kind, ok := classifyBillOrAlert(from, subject, plainBody); ok {
			matchedBill = true
			result.Stats.BillsAndAlertsCount++
			if len(result.BillsAndAlerts) < briefingSectionLimit {
				summary := snippet
				if summary == "" {
					summary = subject
				}
				result.BillsAndAlerts = append(result.BillsAndAlerts, MailBriefingBillItem{
					MailboxID:      mb.ID,
					MailboxAddress: mb.Address,
					MessageID:      msg.ID,
					ThreadID:       threadID,
					From:           from,
					Subject:        subject,
					Summary:        summary,
					Kind:           kind,
					ReceivedAt:     msg.CreatedAt.UTC(),
				})
			}
		}

		if !matchedAction && !matchedBill && isNoiseMessage(from, subject, plainBody, triageRow) {
			result.Stats.NoiseFilteredCount++
		}
	}

	sharedIDs := make([]uint, 0, len(readable))
	for id, mb := range readable {
		if mb.Type == domain.MailboxTypeShared {
			sharedIDs = append(sharedIDs, id)
		}
	}
	slices.Sort(sharedIDs)
	for _, id := range sharedIDs {
		mb := readable[id]
		health := computeSharedMailboxHealth(mb, byMailbox[id], now)
		result.Stats.OverdueSharedCount += health.OverdueCount
		result.SharedMailboxHealth = append(result.SharedMailboxHealth, health)
	}

	result.Headline = deterministicBriefingHeadline(result.Stats, windowHours)
	if enrichAI {
		if aiHeadline, ok := s.enrichBriefingHeadline(ctx, viewer.OrganizationID, result, readable); ok {
			result.Headline = aiHeadline
			result.AIPowered = true
		}
	}
	return result, nil
}

func (s *service) readableMailboxesForViewer(ctx context.Context, viewer domain.OrganizationContext) (map[uint]*domain.Mailbox, []uint, error) {
	var boxes []*domain.Mailbox
	var err error
	if s.inbox != nil {
		boxes, err = s.accessRows(ctx, viewer)
	} else {
		boxes, err = s.visibleMailboxes(ctx, viewer)
	}
	if err != nil {
		return nil, nil, err
	}
	readable := make(map[uint]*domain.Mailbox, len(boxes))
	ids := make([]uint, 0, len(boxes))
	for _, mb := range boxes {
		if mb != nil && mb.OrganizationID == viewer.OrganizationID && mb.Access.View {
			readable[mb.ID] = mb
			ids = append(ids, mb.ID)
		}
	}
	slices.Sort(ids)
	return readable, ids, nil
}

func (s *service) loadBriefingWindowMessages(
	ctx context.Context,
	viewer domain.OrganizationContext,
	mailboxIDs []uint,
	since time.Time,
) ([]*domain.MailMessage, error) {
	if store, ok := s.repo.(mailBriefingStore); ok {
		return store.ListBriefingMessages(ctx, viewer.OrganizationID, mailboxIDs, viewer.MembershipID, since, briefingScanLimit)
	}
	all, _, err := s.repo.ListMessagesForOrganization(ctx, viewer.OrganizationID, mailboxIDs, domain.MailLogFilter{
		Page:    1,
		PerPage: briefingScanLimit,
	})
	if err != nil {
		return nil, err
	}
	if err := s.fillRead(ctx, viewer, all...); err != nil {
		return nil, err
	}
	filtered := make([]*domain.MailMessage, 0, len(all))
	for _, msg := range all {
		if msg == nil || msg.Placement == domain.MailPlacementTrash || msg.CreatedAt.Before(since) {
			continue
		}
		filtered = append(filtered, msg)
	}
	slices.SortFunc(filtered, func(a, b *domain.MailMessage) int {
		if c := b.CreatedAt.Compare(a.CreatedAt); c != 0 {
			return c
		}
		return cmp.Compare(b.ID, a.ID)
	})
	return filtered, nil
}
