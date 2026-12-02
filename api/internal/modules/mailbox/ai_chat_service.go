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
	maxAIChatBodyBytes        = 64 * 1024
	maxAIChatMessageRunes     = 4000
	maxAIChatHistoryTurns     = 20
	maxAIChatHistoryTurnRunes = 1000
	maxAIChatHistoryTotalRunes = 8000
	maxAIChatConfirmItems     = 100
	aiChatModelTimeout        = 20 * time.Second
)

var (
	chatArchiveKeywords = []string{
		"归档", "清理", "收纳", "批量归档", "促销", "营销", "广告", "订阅通知",
		"archive", "clean up", "cleanup", "sweep", "promotions", "newsletters",
	}
	chatDraftKeywords = []string{
		"草稿", "起草", "拟一封", "写一封回复", "帮我回", "帮我回复", "回复这封", "回复他", "回复她",
		"draft a reply", "draft reply", "write a reply", "reply to", "respond to",
	}
	chatBriefingKeywords = []string{
		"简报", "汇总", "概览", "重要邮件", "待办", "没回", "未读", "今天有什么",
		"briefing", "summary", "overview", "urgent", "action required", "unread",
	}
	chatStopWords = []string{
		"帮我", "请问", "一下", "查看", "查找", "搜索", "有没有", "哪些", "什么", "关于", "的邮件", "邮件",
		"草稿", "起草", "回复", "归档", "清理", "please", "find", "search", "show", "emails", "email", "about", "from",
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
		Reply:     fmt.Sprintf("已确认执行：成功将 %d 封邮件移入归档。", applied),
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
			Reply:     "当前没有可整理归档的邮箱或低优通知邮件。",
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
			subj = "(无主题)"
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
			Reply:     "收件箱非常干净，未发现需要归档的促销或订阅通知邮件。",
			Citations: []MailAIChatCitation{},
		}, nil
	}
	summary := fmt.Sprintf("准备归档 %d 封促销/通知类低优邮件（预览模式，确认后生效）", len(previewItems))
	return MailAIChatResult{
		Reply:     fmt.Sprintf("已为您筛选出 %d 封促销与订阅通知邮件。请检查下方预览列表并点击确认后执行归档。", len(previewItems)),
		Citations: citations,
		ActionPreview: &MailAIChatActionPreview{
			Type: "archive_messages", Count: len(previewItems), Summary: summary, Items: previewItems,
		},
	}, nil
}
