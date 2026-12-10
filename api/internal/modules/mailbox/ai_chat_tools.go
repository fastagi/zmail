package mailbox

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mcp"
	"github.com/fastagi/zmail/api/internal/modules/mailbox/triage"
)

// viewerMailToolBackend adapts mailbox operations to mcp.MailToolBackend under a specific
// viewer's organization context and mailbox permissions, with mandatory SecretMasker redaction.
type viewerMailToolBackend struct {
	svc       *service
	viewer    domain.OrganizationContext
	mailboxID *uint
}

var _ mcp.MailToolBackend = (*viewerMailToolBackend)(nil)

// NewMailToolBackend returns an MCP MailToolBackend scoped to viewer (and optional mailboxID).
func (s *service) NewMailToolBackend(viewer domain.OrganizationContext, mailboxID *uint) mcp.MailToolBackend {
	return &viewerMailToolBackend{
		svc:       s,
		viewer:    viewer,
		mailboxID: mailboxID,
	}
}

type chatMailCandidate struct {
	Mailbox  *domain.Mailbox
	Message  *domain.MailMessage
	From     string
	Subject  string
	Snippet  string
	BodyText string
}

func (b *viewerMailToolBackend) readableMailboxes(ctx context.Context) (map[uint]*domain.Mailbox, []uint, error) {
	if b.mailboxID != nil {
		mb, err := b.svc.authorizeMailbox(ctx, b.viewer, *b.mailboxID, canView)
		if err != nil {
			return nil, nil, err
		}
		return map[uint]*domain.Mailbox{mb.ID: mb}, []uint{mb.ID}, nil
	}
	return b.svc.readableMailboxesForViewer(ctx, b.viewer)
}

func (b *viewerMailToolBackend) searchCandidates(
	ctx context.Context,
	input mcp.SearchMailInput,
) ([]chatMailCandidate, error) {
	readable, ids, err := b.readableMailboxes(ctx)
	if err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return []chatMailCandidate{}, nil
	}
	limit := input.Limit
	if limit <= 0 || limit > mcp.MaxSearchMailLimit {
		limit = mcp.DefaultSearchMailLimit
	}

	direction := domain.MailDirection("")
	switch strings.ToLower(strings.TrimSpace(input.Folder)) {
	case "sent":
		direction = domain.MailDirectionOutbound
	case "inbox":
		direction = domain.MailDirectionInbound
	}
	query, ok := cleanSearchQuery(input.Query)
	if !ok {
		query = triage.CutRunes(strings.TrimSpace(input.Query), maxLogQueryLength)
	}

	scanSize := max(limit*3, 60)
	messages, _, err := b.svc.repo.ListMessagesForOrganization(ctx, b.viewer.OrganizationID, ids, domain.MailLogFilter{
		Direction: direction,
		Query:     query,
		Page:      1,
		PerPage:   scanSize,
	})
	if err != nil {
		return nil, err
	}
	if err := b.svc.fillRead(ctx, b.viewer, messages...); err != nil {
		return nil, err
	}

	slices.SortFunc(messages, func(a, c *domain.MailMessage) int {
		if cmpTime := c.CreatedAt.Compare(a.CreatedAt); cmpTime != 0 {
			return cmpTime
		}
		return cmp.Compare(c.ID, a.ID)
	})

	fromFilter := strings.ToLower(strings.TrimSpace(input.From))
	folderFilter := strings.ToLower(strings.TrimSpace(input.Folder))
	lowerQuery := strings.ToLower(query)
	out := make([]chatMailCandidate, 0, min(len(messages), limit))
	for _, msg := range messages {
		if msg == nil || msg.Placement == domain.MailPlacementTrash {
			continue
		}
		mb := readable[msg.MailboxID]
		if mb == nil {
			continue
		}
		if folderFilter == "inbox" && msg.Placement != "" && msg.Placement != domain.MailPlacementDefault {
			continue
		}
		if input.UnreadOnly && msg.Read {
			continue
		}
		sourceMsg := msg
		if sourceMsg.TextBody == "" && sourceMsg.HTMLBody == "" {
			if full, findErr := b.svc.repo.FindMessage(ctx, mb.ID, msg.ID); findErr == nil {
				full.Read = msg.Read
				sourceMsg = full
			}
		}
		masked := maskMessageSecrets(sourceMsg)
		from := formatMaskedSender(sourceMsg)
		if fromFilter != "" && !strings.Contains(strings.ToLower(from), fromFilter) {
			continue
		}
		subj := strings.TrimSpace(masked.Subject)
		if subj == "" {
			subj = "(\u65e0\u4e3b\u9898)"
		}
		plain, _ := maskedPlainBody(masked)
		if lowerQuery != "" && !strings.Contains(strings.ToLower(from+"\n"+subj+"\n"+plain), lowerQuery) {
			continue
		}
		out = append(out, chatMailCandidate{
			Mailbox:  mb,
			Message:  sourceMsg,
			From:     from,
			Subject:  subj,
			Snippet:  inboxSnippet(plain),
			BodyText: triage.CutRunes(plain, 1500),
		})
		if len(out) >= limit {
			break
		}
	}
	return out, nil
}

func (b *viewerMailToolBackend) SearchMail(ctx context.Context, input mcp.SearchMailInput) (mcp.SearchMailOutput, error) {
	candidates, err := b.searchCandidates(ctx, input)
	if err != nil {
		return mcp.SearchMailOutput{}, err
	}
	hits := make([]mcp.SearchMailHit, 0, len(candidates))
	for _, c := range candidates {
		tid := c.Message.ThreadID
		if tid == 0 {
			tid = c.Message.ID
		}
		hits = append(hits, mcp.SearchMailHit{
			MessageID:  formatScopedID(c.Mailbox.ID, c.Message.ID),
			ThreadID:   formatScopedID(c.Mailbox.ID, tid),
			Subject:    c.Subject,
			From:       c.From,
			Snippet:    c.Snippet,
			ReceivedAt: c.Message.CreatedAt.UTC().Format(time.RFC3339),
			Unread:     !c.Message.Read,
		})
	}
	return mcp.SearchMailOutput{Matches: hits, Total: len(hits)}, nil
}

func (b *viewerMailToolBackend) ReadThread(ctx context.Context, input mcp.ReadThreadInput) (mcp.ReadThreadOutput, error) {
	mailboxID, threadOrMsgID, err := b.resolveScopedID(ctx, input.ThreadID, canView)
	if err != nil {
		return mcp.ReadThreadOutput{}, err
	}
	var thread []*domain.MailMessage
	if b.svc.organize != nil {
		thread, _ = b.svc.organize.ThreadMessages(ctx, mailboxID, threadOrMsgID, b.viewer.MembershipID) //nolint:errcheck // an empty thread falls back to the single message below
	}
	if len(thread) == 0 {
		msg, findErr := b.svc.repo.FindMessage(ctx, mailboxID, threadOrMsgID)
		if findErr != nil {
			return mcp.ReadThreadOutput{}, findErr
		}
		thread = []*domain.MailMessage{msg}
	}
	limit := input.Limit
	if limit <= 0 || limit > mcp.MaxReadThreadLimit {
		limit = mcp.DefaultReadThreadLimit
	}
	truncated := false
	if len(thread) > limit {
		thread = thread[len(thread)-limit:]
		truncated = true
	}
	outMsgs := make([]mcp.ThreadMessage, 0, len(thread))
	subject := ""
	for _, msg := range thread {
		masked := maskMessageSecrets(msg)
		if subject == "" && strings.TrimSpace(masked.Subject) != "" {
			subject = strings.TrimSpace(masked.Subject)
		}
		plain, _ := maskedPlainBody(masked)
		outMsgs = append(outMsgs, mcp.ThreadMessage{
			MessageID: formatScopedID(mailboxID, msg.ID),
			From:      formatMaskedSender(msg),
			To:        slices.Clone(msg.To),
			Cc:        slices.Clone(msg.Cc),
			SentAt:    msg.CreatedAt.UTC().Format(time.RFC3339),
			BodyText:  triage.CutRunes(plain, 2000),
		})
	}
	return mcp.ReadThreadOutput{
		ThreadID: formatScopedID(mailboxID, threadOrMsgID), Subject: subject,
		Messages: outMsgs, TotalMessages: len(outMsgs), Truncated: truncated,
	}, nil
}

func (b *viewerMailToolBackend) TriageSummary(ctx context.Context, input mcp.TriageSummaryInput) (mcp.TriageSummaryOutput, error) {
	window := input.WindowHours
	if window <= 0 {
		window = DefaultBriefingWindowHours
	}
	if window > MaxBriefingWindowHours {
		window = MaxBriefingWindowHours
	}
	briefing, err := b.svc.buildMailBriefing(ctx, b.viewer, window, b.mailboxID, false)
	if err != nil {
		return mcp.TriageSummaryOutput{}, err
	}
	limit := input.Limit
	if limit <= 0 {
		limit = mcp.DefaultTriageLimit
	}
	if limit > mcp.MaxTriageLimit {
		limit = mcp.MaxTriageLimit
	}
	truncated := briefing.Stats.ActionRequiredCount > limit
	items := make([]mcp.TriageItem, 0, min(len(briefing.ActionRequired), limit))
	for _, act := range briefing.ActionRequired {
		if len(items) >= limit {
			truncated = true
			break
		}
		items = append(items, mcp.TriageItem{
			ThreadID: formatScopedID(act.MailboxID, act.ThreadID), Subject: act.Subject,
			From: act.From, Priority: act.Category, Reason: act.Summary,
			ReceivedAt: act.ReceivedAt.UTC().Format(time.RFC3339),
		})
	}
	return mcp.TriageSummaryOutput{
		Folder: "inbox", WindowHours: window,
		UnreadCount: briefing.Stats.UnreadTotal, UrgentCount: briefing.Stats.ActionRequiredCount,
		Items: items, Truncated: truncated,
	}, nil
}
