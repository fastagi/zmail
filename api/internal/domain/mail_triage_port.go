package domain

import (
	"context"
	"errors"
	"time"
)

// Mail triage sentinel errors shared across the triage and mailbox modules.
var (
	ErrMailTriageUnavailable = errors.New("ai triage is not configured")
	ErrMailTriageModelFailed = errors.New("ai triage model failed")
	ErrMailAIRateLimited     = errors.New("ai mail rate limit exceeded")
)

// MailTriageSettingView is an organization's AI triage configuration along with instance limits.
type MailTriageSettingView struct {
	MailTriageSettings
	Available        bool
	InstanceDailyCap int
}

// MailTriageSettingInput replaces an organization's AI triage switches.
type MailTriageSettingInput struct {
	Enabled         bool
	DailyMessageCap int
	DraftEnabled    bool
}

// MailTriageOverrideInput is a reader's manual triage decision on one inbound message.
type MailTriageOverrideInput struct {
	Category MailTriageCategory
	DueAt    *time.Time
}

// MailReplyDraftBasis identifies one message or template cited by a generated reply draft.
type MailReplyDraftBasis struct {
	Kind  string
	ID    uint
	Label string
}

// MailReplyDraftInput carries optional tone and custom instructions for reply drafting.
type MailReplyDraftInput struct {
	Tone         string
	Instructions string
}

// MailReplyDraft is a one-shot AI-generated reply draft; it is never persisted.
type MailReplyDraft struct {
	Body  string
	Basis []MailReplyDraftBasis
}

// MailTriagePort is the hexagonal port exposed to the top-level triage module.
type MailTriagePort interface {
	GetTriageSettingPort(ctx context.Context, viewer OrganizationContext) (MailTriageSettingView, error)
	SaveTriageSettingPort(ctx context.Context, viewer OrganizationContext, input MailTriageSettingInput) (MailTriageSettingView, error)
	OverrideTriagePort(ctx context.Context, viewer OrganizationContext, mailboxID, messageID uint, input MailTriageOverrideInput) (*MailTriage, error)
	DraftReplyPort(ctx context.Context, viewer OrganizationContext, mailboxID, messageID uint, input MailReplyDraftInput) (MailReplyDraft, error)
}

// MailSummaryAsk is one thing a thread asks of its reader; DueAt is an ISO 8601 date or empty.
type MailSummaryAsk struct {
	Text  string
	DueAt string
}

// MailSummary is a one-shot AI summary of a message's thread; it is never persisted.
type MailSummary struct {
	Points         []string
	Asks           []MailSummaryAsk
	QuickReplies   []string
	SourceLanguage string
}

// MailTranslation is a one-shot AI translation of one message; it is never persisted.
type MailTranslation struct {
	SourceLanguage string
	Subject        string
	Body           string
}

// MailRewriteInput is text being written from a mailbox and what to do with it.
type MailRewriteInput struct {
	Text         string
	Action       string
	Language     string
	Instructions string
}

// MailAssistPort offers AI reading and writing help: summaries, translations, and rewrites.
type MailAssistPort interface {
	SummarizeMessagePort(ctx context.Context, viewer OrganizationContext, mailboxID, messageID uint, language string) (MailSummary, error)
	TranslateMessagePort(ctx context.Context, viewer OrganizationContext, mailboxID, messageID uint, language string) (MailTranslation, error)
	RewriteTextPort(ctx context.Context, viewer OrganizationContext, mailboxID uint, input MailRewriteInput) (string, error)
}
