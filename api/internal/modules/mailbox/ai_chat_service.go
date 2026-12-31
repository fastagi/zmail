package mailbox

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mcp"
	"github.com/fastagi/zmail/api/internal/modules/mailbox/triage"
)

const (
	maxAIChatBodyBytes         = 64 * 1024
	maxAIChatMessageRunes      = 4000
	maxAIChatHistoryTurns      = 20
	maxAIChatHistoryTurnRunes  = 1000
	maxAIChatHistoryTotalRunes = 8000
	maxAIChatConfirmItems      = 100
	aiChatModelTimeout         = 20 * time.Second
)

// Chinese keywords and copy are \u-escaped so Go source stays English-only (as in secret_mask.go);
// each keyword list mixes Chinese terms with their English equivalents.
var (
	chatArchiveKeywords = []string{
		"\u5f52\u6863", "\u6e05\u7406", "\u6536\u7eb3", "\u6279\u91cf\u5f52\u6863", "\u4fc3\u9500", "\u8425\u9500", "\u5e7f\u544a", "\u8ba2\u9605\u901a\u77e5",
		"archive", "clean up", "cleanup", "sweep", "promotions", "newsletters",
	}
	chatDraftKeywords = []string{
		"\u8349\u7a3f", "\u8d77\u8349", "\u62df\u4e00\u5c01", "\u5199\u4e00\u5c01\u56de\u590d", "\u5e2e\u6211\u56de", "\u5e2e\u6211\u56de\u590d", "\u56de\u590d\u8fd9\u5c01", "\u56de\u590d\u4ed6", "\u56de\u590d\u5979",
		"draft a reply", "draft reply", "write a reply", "reply to", "respond to",
	}
	chatBriefingKeywords = []string{
		"\u7b80\u62a5", "\u6c47\u603b", "\u6982\u89c8", "\u91cd\u8981\u90ae\u4ef6", "\u5f85\u529e", "\u6ca1\u56de", "\u672a\u8bfb", "\u4eca\u5929\u6709\u4ec0\u4e48",
		"briefing", "summary", "overview", "urgent", "action required", "unread",
	}
	chatStopWords = []string{
		"\u5e2e\u6211", "\u8bf7\u95ee", "\u4e00\u4e0b", "\u67e5\u770b", "\u67e5\u627e", "\u641c\u7d22", "\u6709\u6ca1\u6709", "\u54ea\u4e9b", "\u4ec0\u4e48", "\u5173\u4e8e", "\u7684\u90ae\u4ef6", "\u90ae\u4ef6",
		"\u8349\u7a3f", "\u8d77\u8349", "\u56de\u590d", "\u5f52\u6863", "\u6e05\u7406", "please", "find", "search", "show", "emails", "email", "about", "from",
		"draft", "reply", "to", "the", "what", "are", "my",
	}
)

// AIChatService powers the Stage 3 conversational AI Mail Copilot (POST /v1/mail-ai-chat).
type AIChatService interface {
	MailAIChat(ctx context.Context, viewer domain.OrganizationContext, input MailAIChatInput) (MailAIChatResult, error)
	NewMailToolBackend(viewer domain.OrganizationContext, mailboxID *uint) mcp.MailToolBackend
}

// MailAIChatTurn is one message in the conversation history.
type MailAIChatTurn struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// MailAIChatActionTarget identifies one message in a specific mailbox for confirmed mutations.
type MailAIChatActionTarget struct {
	MailboxID uint `json:"mailbox_id"`
	MessageID uint `json:"message_id"`
}

// MailAIChatConfirmInput confirms execution of a previewed batch action.
type MailAIChatConfirmInput struct {
	Type  string                   `json:"type"`
	Items []MailAIChatActionTarget `json:"items"`
}

// MailAIChatInput is the validated service input for MailAIChat.
type MailAIChatInput struct {
	Message       string
	History       []MailAIChatTurn
	MailboxID     *uint
	ConfirmAction *MailAIChatConfirmInput
}

// MailAIChatCitation links a copilot answer back to a specific accessible email.
type MailAIChatCitation struct {
	MailboxID      uint      `json:"mailbox_id"`
	MailboxAddress string    `json:"mailbox_address"`
	MessageID      uint      `json:"message_id"`
	ThreadID       uint      `json:"thread_id"`
	From           string    `json:"from"`
	Subject        string    `json:"subject"`
	Snippet        string    `json:"snippet"`
	ReceivedAt     time.Time `json:"received_at"`
}

// MailAIChatDraft is a non-mutating compose/reply draft proposed by the copilot.
type MailAIChatDraft struct {
	MailboxID        uint   `json:"mailbox_id"`
	ReplyToMessageID uint   `json:"reply_to_message_id"`
	To               string `json:"to"`
	Subject          string `json:"subject"`
	Body             string `json:"body"`
}

// MailAIChatPreviewItem describes one message included in a dry-run batch action preview.
type MailAIChatPreviewItem struct {
	MailboxID      uint      `json:"mailbox_id"`
	MailboxAddress string    `json:"mailbox_address"`
	MessageID      uint      `json:"message_id"`
	From           string    `json:"from"`
	Subject        string    `json:"subject"`
	ReceivedAt     time.Time `json:"received_at"`
}

// MailAIChatActionPreview is a dry-run mutation preview requiring user confirmation.
type MailAIChatActionPreview struct {
	Type    string                  `json:"type"`
	Count   int                     `json:"count"`
	Summary string                  `json:"summary"`
	Items   []MailAIChatPreviewItem `json:"items"`
}

// MailAIChatActionApplied reports the outcome of an explicitly confirmed action.
type MailAIChatActionApplied struct {
	Type         string `json:"type"`
	AppliedCount int    `json:"applied_count"`
}

// MailAIChatResult is the response returned by POST /v1/mail-ai-chat.
type MailAIChatResult struct {
	Reply          string                   `json:"reply"`
	AIPowered      bool                     `json:"ai_powered"`
	Citations      []MailAIChatCitation     `json:"citations"`
	SuggestedDraft *MailAIChatDraft         `json:"suggested_draft,omitempty"`
	ActionPreview  *MailAIChatActionPreview `json:"action_preview,omitempty"`
	ActionApplied  *MailAIChatActionApplied `json:"action_applied,omitempty"`
}

func (s *service) MailAIChat(ctx context.Context, viewer domain.OrganizationContext, input MailAIChatInput) (MailAIChatResult, error) {
	if err := s.takeAIChatRate(ctx, viewer); err != nil {
		return MailAIChatResult{}, err
	}
	if err := validateMailAIChatInput(&input); err != nil {
		return MailAIChatResult{}, err
	}
	if input.MailboxID != nil {
		if _, err := s.authorizeMailbox(ctx, viewer, *input.MailboxID, canView); err != nil {
			return MailAIChatResult{}, err
		}
	}

	if input.ConfirmAction != nil {
		return s.applyConfirmedChatAction(ctx, viewer, input)
	}

	toolBackend := &viewerMailToolBackend{
		svc:       s,
		viewer:    viewer,
		mailboxID: input.MailboxID,
	}

	switch {
	case matchesAnyKeyword(input.Message, chatArchiveKeywords):
		return s.previewArchiveChatAction(ctx, viewer, input)
	case matchesAnyKeyword(input.Message, chatDraftKeywords):
		return s.proposeDraftChatResponse(ctx, viewer, input, toolBackend)
	default:
		return s.answerSearchOrBriefingChat(ctx, viewer, input, toolBackend)
	}
}

func validateMailAIChatInput(input *MailAIChatInput) error {
	invalid := &ValidationError{}
	input.Message = strings.TrimSpace(input.Message)
	if input.ConfirmAction == nil && input.Message == "" {
		invalid.add("message", "is required when confirm_action is absent")
	}
	if !utf8.ValidString(input.Message) {
		invalid.add("message", "must be valid UTF-8")
	} else if utf8.RuneCountInString(input.Message) > maxAIChatMessageRunes {
		invalid.add("message", fmt.Sprintf("must be at most %d characters", maxAIChatMessageRunes))
	}
	if input.MailboxID != nil && *input.MailboxID == 0 {
		invalid.add("mailbox_id", "must be a positive id")
	}
	if len(input.History) > maxAIChatHistoryTurns {
		invalid.add("history", fmt.Sprintf("must contain at most %d turns", maxAIChatHistoryTurns))
	}
	for i := range input.History {
		role := strings.ToLower(strings.TrimSpace(input.History[i].Role))
		if role != "user" && role != "assistant" {
			invalid.add("history", "each turn role must be user or assistant")
			break
		}
		if !utf8.ValidString(input.History[i].Content) {
			invalid.add("history", "each turn content must be valid UTF-8")
			break
		}
		input.History[i].Role = role
		input.History[i].Content = triage.CutRunes(strings.TrimSpace(input.History[i].Content), maxAIChatHistoryTurnRunes)
	}
	if input.ConfirmAction != nil {
		if input.ConfirmAction.Type != "archive_messages" {
			invalid.add("confirm_action.type", "must be archive_messages")
		}
		if len(input.ConfirmAction.Items) == 0 || len(input.ConfirmAction.Items) > maxAIChatConfirmItems {
			invalid.add("confirm_action.items", fmt.Sprintf("must contain 1 to %d items", maxAIChatConfirmItems))
		}
		for _, item := range input.ConfirmAction.Items {
			if item.MailboxID == 0 || item.MessageID == 0 {
				invalid.add("confirm_action.items", "mailbox_id and message_id must be positive")
				break
			}
		}
	}
	return invalid.orNil()
}

func (s *service) applyConfirmedChatAction(
	ctx context.Context,
	viewer domain.OrganizationContext,
	input MailAIChatInput,
) (MailAIChatResult, error) {
	byMailbox := map[uint][]uint{}
	mailboxOrder := []uint{}
	for _, item := range input.ConfirmAction.Items {
		if input.MailboxID != nil && item.MailboxID != *input.MailboxID {
			return MailAIChatResult{}, ErrMailboxNotFound
		}
		if _, seen := byMailbox[item.MailboxID]; !seen {
			mailboxOrder = append(mailboxOrder, item.MailboxID)
		}
		if !slices.Contains(byMailbox[item.MailboxID], item.MessageID) {
			byMailbox[item.MailboxID] = append(byMailbox[item.MailboxID], item.MessageID)
		}
	}
	for _, mbID := range mailboxOrder {
		if _, err := s.authorizeMailbox(ctx, viewer, mbID, canOrganize); err != nil {
			return MailAIChatResult{}, err
		}
	}

	archive := domain.MailPlacementArchive
	applied := 0
	for _, mbID := range mailboxOrder {
		ids := byMailbox[mbID]
		count, err := s.UpdateMessages(ctx, viewer, mbID, ids, MessageUpdate{Placement: &archive})
		if err != nil {
			return MailAIChatResult{}, err
		}
		applied += count
	}

	return MailAIChatResult{
		Reply:     fmt.Sprintf("\u5df2\u786e\u8ba4\u6267\u884c\uff1a\u6210\u529f\u5c06 %d \u5c01\u90ae\u4ef6\u79fb\u5165\u5f52\u6863\u3002", applied),
		AIPowered: false,
		Citations: []MailAIChatCitation{},
		ActionApplied: &MailAIChatActionApplied{
			Type:         "archive_messages",
			AppliedCount: applied,
		},
	}, nil
}

func (s *service) previewArchiveChatAction(
	ctx context.Context,
	viewer domain.OrganizationContext,
	input MailAIChatInput,
) (MailAIChatResult, error) {
	var organizable map[uint]*domain.Mailbox
	var ids []uint
	if input.MailboxID != nil {
		mb, err := s.authorizeMailbox(ctx, viewer, *input.MailboxID, canOrganize)
		if err != nil {
			return MailAIChatResult{}, err
		}
		organizable = map[uint]*domain.Mailbox{mb.ID: mb}
		ids = []uint{mb.ID}
	} else {
		readable, _, err := s.readableMailboxesForViewer(ctx, viewer)
		if err != nil {
			return MailAIChatResult{}, err
		}
		organizable = make(map[uint]*domain.Mailbox)
		for id, mb := range readable {
			if mb.Access.Organize {
				organizable[id] = mb
				ids = append(ids, id)
			}
		}
		slices.Sort(ids)
		if len(ids) == 0 && len(readable) > 0 {
			return MailAIChatResult{}, domain.ErrPermissionDenied
		}
	}

	if len(ids) == 0 {
		return MailAIChatResult{
			Reply:     "\u5f53\u524d\u6ca1\u6709\u53ef\u6574\u7406\u5f52\u6863\u7684\u90ae\u7bb1\u6216\u4f4e\u4f18\u901a\u77e5\u90ae\u4ef6\u3002",
			Citations: []MailAIChatCitation{},
		}, nil
	}

	since := s.now().UTC().Add(-7 * 24 * time.Hour)
	messages, err := s.loadBriefingWindowMessages(ctx, viewer, ids, since)
	if err != nil {
		return MailAIChatResult{}, err
	}

	previewItems := make([]MailAIChatPreviewItem, 0, 20)
	citations := make([]MailAIChatCitation, 0, 10)
	for _, msg := range messages {
		if msg.Direction != domain.MailDirectionInbound || (msg.Placement != "" && msg.Placement != domain.MailPlacementDefault) {
			continue
		}
		mb := organizable[msg.MailboxID]
		if mb == nil {
			continue
		}
		masked := maskMessageSecrets(msg)
		from := formatMaskedSender(msg)
		subj := strings.TrimSpace(masked.Subject)
		if subj == "" {
			subj = "(\u65e0\u4e3b\u9898)"
		}
		plain, _ := maskedPlainBody(masked)
		if !isNoiseMessage(from, subj, plain, nil) {
			continue
		}
		previewItems = append(previewItems, MailAIChatPreviewItem{
			MailboxID: mb.ID, MailboxAddress: mb.Address, MessageID: msg.ID,
			From: from, Subject: subj, ReceivedAt: msg.CreatedAt.UTC(),
		})
		if len(citations) < 8 {
			tid := msg.ThreadID
			if tid == 0 {
				tid = msg.ID
			}
			citations = append(citations, MailAIChatCitation{
				MailboxID: mb.ID, MailboxAddress: mb.Address, MessageID: msg.ID, ThreadID: tid,
				From: from, Subject: subj, Snippet: inboxSnippet(plain), ReceivedAt: msg.CreatedAt.UTC(),
			})
		}
		if len(previewItems) >= maxAIChatConfirmItems {
			break
		}
	}

	if len(previewItems) == 0 {
		return MailAIChatResult{
			Reply:     "\u6536\u4ef6\u7bb1\u975e\u5e38\u5e72\u51c0\uff0c\u672a\u53d1\u73b0\u9700\u8981\u5f52\u6863\u7684\u4fc3\u9500\u6216\u8ba2\u9605\u901a\u77e5\u90ae\u4ef6\u3002",
			Citations: []MailAIChatCitation{},
		}, nil
	}
	summary := fmt.Sprintf("\u51c6\u5907\u5f52\u6863 %d \u5c01\u4fc3\u9500/\u901a\u77e5\u7c7b\u4f4e\u4f18\u90ae\u4ef6\uff08\u9884\u89c8\u6a21\u5f0f\uff0c\u786e\u8ba4\u540e\u751f\u6548\uff09", len(previewItems))
	return MailAIChatResult{
		Reply:     fmt.Sprintf("\u5df2\u4e3a\u60a8\u7b5b\u9009\u51fa %d \u5c01\u4fc3\u9500\u4e0e\u8ba2\u9605\u901a\u77e5\u90ae\u4ef6\u3002\u8bf7\u68c0\u67e5\u4e0b\u65b9\u9884\u89c8\u5217\u8868\u5e76\u70b9\u51fb\u786e\u8ba4\u540e\u6267\u884c\u5f52\u6863\u3002", len(previewItems)),
		Citations: citations,
		ActionPreview: &MailAIChatActionPreview{
			Type: "archive_messages", Count: len(previewItems), Summary: summary, Items: previewItems,
		},
	}, nil
}
