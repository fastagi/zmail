package mailbox

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/modules/mailbox/triage"
)

// Reading and writing help built on the AI triage model: a thread summary, a message translation,
// and a rewrite of text being written. Each call needs the organization's AI triage switch on,
// counts against its daily AI budget and per-minute limits, and stores nothing.

type (
	MailSummary     = triage.SummaryOutput
	MailTranslation = triage.TranslateOutput
	MailRewrite     = triage.RewriteOutput
)

// RewriteTextInput is a rewrite request for text the caller is writing from a mailbox.
type RewriteTextInput struct {
	Text         string
	Action       string
	Language     string
	Instructions string
}

func validateAssistLanguage(invalid *ValidationError, field, language string, required bool) string {
	language = strings.TrimSpace(language)
	if language == "" {
		if required {
			invalid.add(field, "is required")
		}
		return ""
	}
	if _, ok := triage.Languages[language]; !ok {
		invalid.add(field, "must be one of: zh-Hans, zh-Hant, en, ja, ko, fr, de, es")
	}
	return language
}

func (s *service) assistModel() (triage.AssistModel, error) {
	model, ok := s.triageModel.(triage.AssistModel)
	if !ok {
		return nil, fmt.Errorf("%w: the model offers no reading help", ErrTriageUnavailable)
	}
	return model, nil
}

// reserveAssistCall applies the per-minute limits and the organization's daily AI budget.
func (s *service) reserveAssistCall(ctx context.Context, viewer domain.OrganizationContext, settings domain.MailTriageSettings) error {
	if err := takeDualAIRateLimit(ctx, s.aiLimits.assistUser, s.aiLimits.assistOrg, viewer); err != nil {
		return err
	}
	reserved, err := s.reserveDailyAICall(ctx, settings)
	if err != nil {
		return err
	}
	if !reserved {
		return &RetryAfterError{Err: domain.ErrMailAIRateLimited, RetryAfter: untilNextUTCDay(s.now())}
	}
	return nil
}

// threadUpTo returns the thread of message up to and including it, oldest first.
func (s *service) threadUpTo(ctx context.Context, viewer domain.OrganizationContext, mailbox *domain.Mailbox, message *domain.MailMessage) ([]*domain.MailMessage, error) {
	thread := []*domain.MailMessage{message}
	if s.organize == nil || message.ThreadID == 0 {
		return thread, nil
	}
	messages, err := s.organize.ThreadMessages(ctx, mailbox.ID, message.ThreadID, viewer.MembershipID)
	if err != nil {
		return nil, err
	}
	thread = thread[:0]
	for _, item := range messages {
		if item.CreatedAt.After(message.CreatedAt) {
			break
		}
		thread = append(thread, item)
	}
	if len(thread) == 0 || thread[len(thread)-1].ID != message.ID {
		thread = append(thread, message)
	}
	return thread, nil
}

func (s *service) mailboxRoleName(ctx context.Context, viewer domain.OrganizationContext, mailbox *domain.Mailbox) string {
	if mailbox.RoleID == nil || s.roles == nil {
		return ""
	}
	if role, err := s.roles.FindMailRole(ctx, viewer.OrganizationID, *mailbox.RoleID); err == nil {
		return role.Name
	}
	return ""
}

func assistModelError(ctx context.Context, err error, event string, messageID uint) error {
	if errors.Is(err, ErrTriageUnavailable) {
		return err
	}
	slog.WarnContext(ctx, event, slog.Uint64("message_id", uint64(messageID)))
	return fmt.Errorf("%w: %s", ErrTriageModelFailed, event)
}

// SummarizeMessage summarizes the thread of a message up to it, in language. It needs view; quick
// replies come only when the caller may send from the mailbox and reply drafts are on.
func (s *service) SummarizeMessage(ctx context.Context, viewer domain.OrganizationContext, mailboxID, messageID uint, language string) (MailSummary, error) {
	invalid := &ValidationError{}
	language = validateAssistLanguage(invalid, "language", language, true)
	if err := invalid.orNil(); err != nil {
		return MailSummary{}, err
	}
	settings, err := s.activeTriageSettings(ctx, viewer.OrganizationID)
	if err != nil {
		return MailSummary{}, err
	}
	model, err := s.assistModel()
	if err != nil {
		return MailSummary{}, err
	}
	mailbox, err := s.authorizeMailbox(ctx, viewer, mailboxID, canView)
	if err != nil {
		return MailSummary{}, err
	}
	message, err := s.repo.FindMessage(ctx, mailbox.ID, messageID)
	if err != nil {
		return MailSummary{}, err
	}
	withReplies := false
	if settings.DraftEnabled && message.Direction == domain.MailDirectionInbound {
		if access, accessErr := s.accessFor(ctx, viewer, mailbox); accessErr == nil {
			withReplies = access.Send
		}
	}
	thread, err := s.threadUpTo(ctx, viewer, mailbox, message)
	if err != nil {
		return MailSummary{}, err
	}
	input := triage.BuildSummaryInput(thread, s.mailboxRoleName(ctx, viewer, mailbox), language, withReplies, mailboxSecretMasker{})
	if err = s.reserveAssistCall(ctx, viewer, settings); err != nil {
		return MailSummary{}, err
	}
	callContext, cancel := context.WithTimeout(ctx, triageCallTimeout)
	defer cancel()
	output, err := model.Summarize(callContext, input)
	if err != nil {
		return MailSummary{}, assistModelError(ctx, err, "mail_assist.summary_failed", message.ID)
	}
	summary, err := triage.ValidateSummaryOutput(output, withReplies, mailboxSecretMasker{})
	if err != nil {
		return MailSummary{}, err
	}
	slog.InfoContext(ctx, "mail_assist.summarized", slog.Uint64("message_id", uint64(message.ID)), slog.Int("messages", len(input.Messages)))
	return summary, nil
}

// TranslateMessage translates one message into language. It needs view.
func (s *service) TranslateMessage(ctx context.Context, viewer domain.OrganizationContext, mailboxID, messageID uint, language string) (MailTranslation, error) {
	invalid := &ValidationError{}
	language = validateAssistLanguage(invalid, "language", language, true)
	if err := invalid.orNil(); err != nil {
		return MailTranslation{}, err
	}
	settings, err := s.activeTriageSettings(ctx, viewer.OrganizationID)
	if err != nil {
		return MailTranslation{}, err
	}
	model, err := s.assistModel()
	if err != nil {
		return MailTranslation{}, err
	}
	mailbox, err := s.authorizeMailbox(ctx, viewer, mailboxID, canView)
	if err != nil {
		return MailTranslation{}, err
	}
	message, err := s.repo.FindMessage(ctx, mailbox.ID, messageID)
	if err != nil {
		return MailTranslation{}, err
	}
	input := triage.BuildTranslateInput(message, language, mailboxSecretMasker{})
	if err = s.reserveAssistCall(ctx, viewer, settings); err != nil {
		return MailTranslation{}, err
	}
	callContext, cancel := context.WithTimeout(ctx, triageCallTimeout)
	defer cancel()
	output, err := model.Translate(callContext, input)
	if err != nil {
		return MailTranslation{}, assistModelError(ctx, err, "mail_assist.translate_failed", message.ID)
	}
	translation, err := triage.ValidateTranslateOutput(output, mailboxSecretMasker{})
	if err != nil {
		return MailTranslation{}, err
	}
	slog.InfoContext(ctx, "mail_assist.translated", slog.Uint64("message_id", uint64(message.ID)), slog.String("language", language))
	return translation, nil
}

// RewriteText rewrites text the caller is writing from a mailbox. It needs send and reply drafts on.
func (s *service) RewriteText(ctx context.Context, viewer domain.OrganizationContext, mailboxID uint, input RewriteTextInput) (MailRewrite, error) {
	invalid := &ValidationError{}
	text := strings.TrimSpace(input.Text)
	switch {
	case text == "":
		invalid.add("text", "is required")
	case !utf8.ValidString(text):
		invalid.add("text", "must be valid UTF-8")
	case utf8.RuneCountInString(text) > triage.MaxRewriteTextLength:
		invalid.add("text", fmt.Sprintf("must be at most %d characters", triage.MaxRewriteTextLength))
	}
	action := strings.ToLower(strings.TrimSpace(input.Action))
	if !slices.Contains(triage.RewriteActions, action) {
		invalid.add("action", "must be one of: shorter, formal, friendly, fix, translate, custom")
	}
	language := validateAssistLanguage(invalid, "language", input.Language, action == "translate")
	instructions := strings.TrimSpace(input.Instructions)
	switch {
	case !utf8.ValidString(instructions):
		invalid.add("instructions", "must be valid UTF-8")
	case utf8.RuneCountInString(instructions) > triage.MaxDraftInstructionsLength:
		invalid.add("instructions", fmt.Sprintf("must be at most %d characters", triage.MaxDraftInstructionsLength))
	case action == "custom" && instructions == "":
		invalid.add("instructions", "is required with custom")
	}
	if err := invalid.orNil(); err != nil {
		return MailRewrite{}, err
	}
	settings, err := s.activeTriageSettings(ctx, viewer.OrganizationID)
	if err != nil {
		return MailRewrite{}, err
	}
	if !settings.DraftEnabled {
		return MailRewrite{}, fmt.Errorf("%w: reply drafts are off for the organization", ErrTriageUnavailable)
	}
	model, err := s.assistModel()
	if err != nil {
		return MailRewrite{}, err
	}
	mailbox, err := s.authorizeMailbox(ctx, viewer, mailboxID, canSend)
	if err != nil {
		return MailRewrite{}, err
	}
	masked, _ := maskSecretsInText(text)
	maskedInstructions, _ := maskSecretsInText(instructions)
	request := triage.RewriteInput{Text: masked, Action: action, Language: language, Instructions: maskedInstructions}
	if err = s.reserveAssistCall(ctx, viewer, settings); err != nil {
		return MailRewrite{}, err
	}
	callContext, cancel := context.WithTimeout(ctx, triageCallTimeout)
	defer cancel()
	output, err := model.Rewrite(callContext, request)
	if err != nil {
		return MailRewrite{}, assistModelError(ctx, err, "mail_assist.rewrite_failed", 0)
	}
	rewrite, err := triage.ValidateRewriteOutput(output, mailboxSecretMasker{})
	if err != nil {
		return MailRewrite{}, err
	}
	slog.InfoContext(ctx, "mail_assist.rewritten", slog.Uint64("mailbox_id", uint64(mailbox.ID)), slog.String("action", action))
	return rewrite, nil
}
