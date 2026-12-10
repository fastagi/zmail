package domain

import (
	"context"
	"time"
)

// MailBotFilterMode controls which inbound mail triggers a bot notification.
type MailBotFilterMode string

const (
	MailBotFilterImportantOnly MailBotFilterMode = "important_only"
	MailBotFilterAll           MailBotFilterMode = "all"
	MailBotFilterUrgentOnly    MailBotFilterMode = "urgent_only"
)

// Default values for a member's mail bot preferences before saving.
const (
	DefaultMailBotFilterMode       = string(MailBotFilterImportantOnly)
	DefaultMailBotDNDStart         = "23:00"
	DefaultMailBotDNDEnd           = "08:00"
	DefaultMailBotTimezone         = "Asia/Shanghai"
	DefaultMailBotMorningBriefTime = "09:30"
	DefaultMailBotEveningBriefTime = "18:00"
)

// MailBotSettings holds one member's bot webhook and briefing schedule preferences within an organization.
type MailBotSettings struct {
	ID                       uint
	OrganizationID           uint
	UserID                   uint
	Enabled                  bool
	EncryptedFeishuWebhook   string
	FeishuWebhookMasked      string
	EncryptedFeishuSecret    string
	EncryptedWhatsAppWebhook string
	WhatsAppWebhookMasked    string
	FilterMode               string
	DNDEnabled               bool
	DNDStart                 string
	DNDEnd                   string
	Timezone                 string
	MorningBriefTime         string
	EveningBriefTime         string
	LastBriefSentAt          *time.Time
	Saved                    bool
	CreatedAt                time.Time
	UpdatedAt                time.Time
}

// DefaultMailBotSettings returns unsaved default bot preferences for (organizationID, userID).
func DefaultMailBotSettings(organizationID, userID uint) MailBotSettings {
	return MailBotSettings{
		OrganizationID:   organizationID,
		UserID:           userID,
		Enabled:          false,
		FilterMode:       DefaultMailBotFilterMode,
		DNDEnabled:       true,
		DNDStart:         DefaultMailBotDNDStart,
		DNDEnd:           DefaultMailBotDNDEnd,
		Timezone:         DefaultMailBotTimezone,
		MorningBriefTime: DefaultMailBotMorningBriefTime,
		EveningBriefTime: DefaultMailBotEveningBriefTime,
	}
}

// HasFeishuWebhook reports whether a Feishu bot webhook is stored.
func (s MailBotSettings) HasFeishuWebhook() bool {
	return s.EncryptedFeishuWebhook != ""
}

// HasFeishuSecret reports whether a Feishu signing secret is stored.
func (s MailBotSettings) HasFeishuSecret() bool {
	return s.EncryptedFeishuSecret != ""
}

// HasWhatsAppWebhook reports whether a WhatsApp bot webhook is stored.
func (s MailBotSettings) HasWhatsAppWebhook() bool {
	return s.EncryptedWhatsAppWebhook != ""
}

// MailBotSettingsRepository persists per-member bot settings.
type MailBotSettingsRepository interface {
	FindMailBotSettings(ctx context.Context, organizationID, userID uint) (MailBotSettings, error)
	SaveMailBotSettings(ctx context.Context, settings MailBotSettings, now time.Time) (MailBotSettings, error)
}
