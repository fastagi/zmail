package mailbox

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/fastagi/zmail/api/internal/domain"
)

// MailBotSettingsPO persists one member's bot settings row in mail_bot_settings.
type MailBotSettingsPO struct {
	ID                       uint       `gorm:"primaryKey"`
	OrganizationID           uint       `gorm:"not null;uniqueIndex:idx_mail_bot_settings_org_user"`
	UserID                   uint       `gorm:"not null;uniqueIndex:idx_mail_bot_settings_org_user"`
	Enabled                  bool       `gorm:"not null;default:false"`
	EncryptedFeishuWebhook   string     `gorm:"type:text;not null;default:''" json:"-"`
	FeishuWebhookMasked      string     `gorm:"size:255;not null;default:''"`
	EncryptedFeishuSecret    string     `gorm:"type:text;not null;default:''" json:"-"`
	EncryptedWhatsAppWebhook string     `gorm:"column:encrypted_whatsapp_webhook;type:text;not null;default:''" json:"-"`
	WhatsAppWebhookMasked    string     `gorm:"column:whatsapp_webhook_masked;size:255;not null;default:''"`
	FilterMode               string     `gorm:"size:32;not null;default:'important_only'"`
	DNDEnabled               bool       `gorm:"not null;default:true"`
	DNDStart                 string     `gorm:"size:5;not null;default:'23:00'"`
	DNDEnd                   string     `gorm:"size:5;not null;default:'08:00'"`
	Timezone                 string     `gorm:"size:64;not null;default:'Asia/Shanghai'"`
	MorningBriefTime         string     `gorm:"size:5;not null;default:'09:30'"`
	EveningBriefTime         string     `gorm:"size:5;not null;default:'18:00'"`
	LastBriefSentAt          *time.Time `gorm:"type:timestamptz"`
	CreatedAt                time.Time
	UpdatedAt                time.Time
}

func (MailBotSettingsPO) TableName() string { return "mail_bot_settings" }

var _ domain.MailBotSettingsRepository = (*repository)(nil)

func (po MailBotSettingsPO) toDomain() domain.MailBotSettings {
	out := domain.MailBotSettings{
		ID:                       po.ID,
		OrganizationID:           po.OrganizationID,
		UserID:                   po.UserID,
		Enabled:                  po.Enabled,
		EncryptedFeishuWebhook:   po.EncryptedFeishuWebhook,
		FeishuWebhookMasked:      po.FeishuWebhookMasked,
		EncryptedFeishuSecret:    po.EncryptedFeishuSecret,
		EncryptedWhatsAppWebhook: po.EncryptedWhatsAppWebhook,
		WhatsAppWebhookMasked:    po.WhatsAppWebhookMasked,
		FilterMode:               po.FilterMode,
		DNDEnabled:               po.DNDEnabled,
		DNDStart:                 po.DNDStart,
		DNDEnd:                   po.DNDEnd,
		Timezone:                 po.Timezone,
		MorningBriefTime:         po.MorningBriefTime,
		EveningBriefTime:         po.EveningBriefTime,
		Saved:                    true,
		CreatedAt:                po.CreatedAt.UTC(),
		UpdatedAt:                po.UpdatedAt.UTC(),
	}
	if po.LastBriefSentAt != nil {
		ts := po.LastBriefSentAt.UTC()
		out.LastBriefSentAt = &ts
	}
	return out
}

// FindMailBotSettings reads the member's bot preferences; a missing row returns defaults with Saved=false.
func (r *repository) FindMailBotSettings(ctx context.Context, organizationID, userID uint) (domain.MailBotSettings, error) {
	defaults := domain.DefaultMailBotSettings(organizationID, userID)
	if r.db == nil {
		return defaults, domain.ErrServiceUnavailable
	}
	var po MailBotSettingsPO
	err := r.conn(ctx).Where("organization_id = ? AND user_id = ?", organizationID, userID).Take(&po).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return defaults, nil
	}
	if err != nil {
		return defaults, err
	}
	return po.toDomain(), nil
}

// SaveMailBotSettings upserts the member's bot preferences keyed by (organization_id, user_id).
func (r *repository) SaveMailBotSettings(ctx context.Context, settings domain.MailBotSettings, now time.Time) (domain.MailBotSettings, error) {
	if r.db == nil {
		return settings, domain.ErrServiceUnavailable
	}
	po := MailBotSettingsPO{
		OrganizationID:           settings.OrganizationID,
		UserID:                   settings.UserID,
		Enabled:                  settings.Enabled,
		EncryptedFeishuWebhook:   settings.EncryptedFeishuWebhook,
		FeishuWebhookMasked:      settings.FeishuWebhookMasked,
		EncryptedFeishuSecret:    settings.EncryptedFeishuSecret,
		EncryptedWhatsAppWebhook: settings.EncryptedWhatsAppWebhook,
		WhatsAppWebhookMasked:    settings.WhatsAppWebhookMasked,
		FilterMode:               settings.FilterMode,
		DNDEnabled:               settings.DNDEnabled,
		DNDStart:                 settings.DNDStart,
		DNDEnd:                   settings.DNDEnd,
		Timezone:                 settings.Timezone,
		MorningBriefTime:         settings.MorningBriefTime,
		EveningBriefTime:         settings.EveningBriefTime,
		LastBriefSentAt:          settings.LastBriefSentAt,
		CreatedAt:                now.UTC(),
		UpdatedAt:                now.UTC(),
	}
	err := r.conn(ctx).Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "organization_id"}, {Name: "user_id"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"enabled",
			"encrypted_feishu_webhook",
			"feishu_webhook_masked",
			"encrypted_feishu_secret",
			"encrypted_whatsapp_webhook",
			"whatsapp_webhook_masked",
			"filter_mode",
			"dnd_enabled",
			"dnd_start",
			"dnd_end",
			"timezone",
			"morning_brief_time",
			"evening_brief_time",
			"last_brief_sent_at",
			"updated_at",
		}),
	}).Create(&po).Error
	if err != nil {
		return settings, err
	}
	return r.FindMailBotSettings(ctx, settings.OrganizationID, settings.UserID)
}
