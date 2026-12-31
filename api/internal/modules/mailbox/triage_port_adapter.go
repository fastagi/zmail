package mailbox

import (
	"context"

	"github.com/fastagi/zmail/api/internal/domain"
)

var _ domain.MailTriagePort = (*service)(nil)

func (s *service) GetTriageSettingPort(ctx context.Context, viewer domain.OrganizationContext) (domain.MailTriageSettingView, error) {
	setting, err := s.TriageSetting(ctx, viewer)
	if err != nil {
		return domain.MailTriageSettingView{}, err
	}
	return domain.MailTriageSettingView{
		MailTriageSettings: setting.MailTriageSettings,
		Available:          setting.Available,
		InstanceDailyCap:   setting.InstanceDailyCap,
	}, nil
}

func (s *service) SaveTriageSettingPort(ctx context.Context, viewer domain.OrganizationContext, input domain.MailTriageSettingInput) (domain.MailTriageSettingView, error) {
	setting, err := s.SaveTriageSetting(ctx, viewer, TriageSettingInput{
		Enabled:         input.Enabled,
		DailyMessageCap: input.DailyMessageCap,
		DraftEnabled:    input.DraftEnabled,
	})
	if err != nil {
		return domain.MailTriageSettingView{}, err
	}
	return domain.MailTriageSettingView{
		MailTriageSettings: setting.MailTriageSettings,
		Available:          setting.Available,
		InstanceDailyCap:   setting.InstanceDailyCap,
	}, nil
}

func (s *service) OverrideTriagePort(ctx context.Context, viewer domain.OrganizationContext, mailboxID, messageID uint, input domain.MailTriageOverrideInput) (*domain.MailTriage, error) {
	return s.OverrideTriage(ctx, viewer, mailboxID, messageID, TriageOverrideInput{
		Category: input.Category,
		DueAt:    input.DueAt,
	})
}

func (s *service) DraftReplyPort(ctx context.Context, viewer domain.OrganizationContext, mailboxID, messageID uint, input domain.MailReplyDraftInput) (domain.MailReplyDraft, error) {
	draft, err := s.DraftReply(ctx, viewer, mailboxID, messageID, DraftReplyOptions{
		Tone:         input.Tone,
		Instructions: input.Instructions,
	})
	if err != nil {
		return domain.MailReplyDraft{}, err
	}
	basis := make([]domain.MailReplyDraftBasis, 0, len(draft.Basis))
	for _, item := range draft.Basis {
		basis = append(basis, domain.MailReplyDraftBasis{
			Kind:  item.Kind,
			ID:    item.ID,
			Label: item.Label,
		})
	}
	return domain.MailReplyDraft{
		Body:  draft.Body,
		Basis: basis,
	}, nil
}

var _ domain.MailAssistPort = (*service)(nil)

func (s *service) SummarizeMessagePort(ctx context.Context, viewer domain.OrganizationContext, mailboxID, messageID uint, language string) (domain.MailSummary, error) {
	summary, err := s.SummarizeMessage(ctx, viewer, mailboxID, messageID, language)
	if err != nil {
		return domain.MailSummary{}, err
	}
	asks := make([]domain.MailSummaryAsk, 0, len(summary.Asks))
	for _, ask := range summary.Asks {
		asks = append(asks, domain.MailSummaryAsk{Text: ask.Text, DueAt: ask.DueAt})
	}
	return domain.MailSummary{Points: summary.Points, Asks: asks, QuickReplies: summary.QuickReplies, SourceLanguage: summary.SourceLanguage}, nil
}

func (s *service) TranslateMessagePort(ctx context.Context, viewer domain.OrganizationContext, mailboxID, messageID uint, language string) (domain.MailTranslation, error) {
	translation, err := s.TranslateMessage(ctx, viewer, mailboxID, messageID, language)
	if err != nil {
		return domain.MailTranslation{}, err
	}
	return domain.MailTranslation{SourceLanguage: translation.SourceLanguage, Subject: translation.Subject, Body: translation.Body}, nil
}

func (s *service) RewriteTextPort(ctx context.Context, viewer domain.OrganizationContext, mailboxID uint, input domain.MailRewriteInput) (string, error) {
	rewrite, err := s.RewriteText(ctx, viewer, mailboxID, RewriteTextInput{
		Text: input.Text, Action: input.Action, Language: input.Language, Instructions: input.Instructions,
	})
	return rewrite.Text, err
}
