package mailbox

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"math"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/domain"
	httphandler "github.com/fastagi/zmail/api/pkg/handler"
	"github.com/fastagi/zmail/api/pkg/response"
)

// MailBotSettingsResponse is the safe JSON representation of a member's bot preferences.
type MailBotSettingsResponse struct {
	Enabled               bool       `json:"enabled"`
	FeishuWebhookMasked   string     `json:"feishu_webhook_masked"`
	HasFeishuWebhook      bool       `json:"has_feishu_webhook"`
	HasFeishuSecret       bool       `json:"has_feishu_secret"`
	WhatsAppWebhookMasked string     `json:"whatsapp_webhook_masked"`
	HasWhatsAppWebhook    bool       `json:"has_whatsapp_webhook"`
	FilterMode            string     `json:"filter_mode"`
	DNDEnabled          bool       `json:"dnd_enabled"`
	DNDStart            string     `json:"dnd_start"`
	DNDEnd              string     `json:"dnd_end"`
	Timezone            string     `json:"timezone"`
	MorningBriefTime    string     `json:"morning_brief_time"`
	EveningBriefTime    string     `json:"evening_brief_time"`
	LastBriefSentAt     *time.Time `json:"last_brief_sent_at"`
	UpdatedAt           *time.Time `json:"updated_at"`
}

func toMailBotSettingsResponse(settings domain.MailBotSettings) MailBotSettingsResponse {
	res := MailBotSettingsResponse{
		Enabled:               settings.Enabled,
		FeishuWebhookMasked:   settings.FeishuWebhookMasked,
		HasFeishuWebhook:      settings.HasFeishuWebhook(),
		HasFeishuSecret:       settings.HasFeishuSecret(),
		WhatsAppWebhookMasked: settings.WhatsAppWebhookMasked,
		HasWhatsAppWebhook:    settings.HasWhatsAppWebhook(),
		FilterMode:            settings.FilterMode,
		DNDEnabled:          settings.DNDEnabled,
		DNDStart:            settings.DNDStart,
		DNDEnd:              settings.DNDEnd,
		Timezone:            settings.Timezone,
		MorningBriefTime:    settings.MorningBriefTime,
		EveningBriefTime:    settings.EveningBriefTime,
		LastBriefSentAt:     settings.LastBriefSentAt,
	}
	if settings.Saved {
		ts := settings.UpdatedAt.UTC()
		res.UpdatedAt = &ts
	}
	return res
}

// UpdateMailBotSettingsRequest updates a member's bot push and briefing schedule settings.
type UpdateMailBotSettingsRequest struct {
	Enabled            *bool   `json:"enabled"`
	FeishuWebhookURL   *string `json:"feishu_webhook_url"`
	FeishuSecret       *string `json:"feishu_secret"`
	WhatsAppWebhookURL *string `json:"whatsapp_webhook_url"`
	FilterMode         *string `json:"filter_mode"`
	DNDEnabled         *bool   `json:"dnd_enabled"`
	DNDStart           *string `json:"dnd_start"`
	DNDEnd             *string `json:"dnd_end"`
	Timezone           *string `json:"timezone"`
	MorningBriefTime   *string `json:"morning_brief_time"`
	EveningBriefTime   *string `json:"evening_brief_time"`
}

// TestMailBotSettingsRequest triggers a test bot card push and returns a preview.
type TestMailBotSettingsRequest struct {
	Kind string `json:"kind"`
}

// GetMailBotSettings returns the signed-in member's bot settings in the active organization.
func (h *Handler) GetMailBotSettings(c *gin.Context) {
	viewer, ok := organizationScope(c)
	if !ok {
		return
	}
	settings, err := h.service.GetMailBotSettings(c.Request.Context(), viewer)
	if err != nil {
		response.HandleError(c, "Failed to read mail bot settings", err)
		return
	}
	privateResponse(c)
	response.Success(c, toMailBotSettingsResponse(settings))
}

// UpdateMailBotSettings saves the signed-in member's bot settings in the active organization.
func (h *Handler) UpdateMailBotSettings(c *gin.Context) {
	viewer, ok := organizationScope(c)
	if !ok {
		return
	}
	var req UpdateMailBotSettingsRequest
	if !httphandler.BindJSON(c, &req) {
		return
	}
	saved, err := h.service.UpdateMailBotSettings(c.Request.Context(), viewer, UpdateMailBotSettingsInput{
		Enabled:            req.Enabled,
		FeishuWebhookURL:   req.FeishuWebhookURL,
		FeishuSecret:       req.FeishuSecret,
		WhatsAppWebhookURL: req.WhatsAppWebhookURL,
		FilterMode:         req.FilterMode,
		DNDEnabled:         req.DNDEnabled,
		DNDStart:           req.DNDStart,
		DNDEnd:             req.DNDEnd,
		Timezone:           req.Timezone,
		MorningBriefTime:   req.MorningBriefTime,
		EveningBriefTime:   req.EveningBriefTime,
	})
	if err != nil {
		respondOrganizeError(c, "Failed to update mail bot settings", err)
		return
	}
	privateResponse(c)
	response.Success(c, toMailBotSettingsResponse(saved))
}

// TestMailBotSettings previews and optionally sends a signed Feishu card for the member.
func (h *Handler) TestMailBotSettings(c *gin.Context) {
	viewer, ok := organizationScope(c)
	if !ok {
		return
	}
	var req TestMailBotSettingsRequest
	if c.Request != nil && c.Request.Body != nil {
		raw, err := io.ReadAll(io.LimitReader(c.Request.Body, 8*1024))
		if err != nil {
			httphandler.WriteBodyError(c, err)
			return
		}
		if len(bytes.TrimSpace(raw)) > 0 {
			if err := json.NewDecoder(bytes.NewReader(raw)).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
				httphandler.WriteBodyError(c, err)
				return
			}
		}
	}
	result, err := h.service.TestMailBotSettings(c.Request.Context(), viewer, req.Kind)
	if err != nil {
		var retry *RetryAfterError
		if errors.As(err, &retry) {
			c.Header("Retry-After", strconv.Itoa(max(1, int(math.Ceil(retry.RetryAfter.Seconds())))))
		}
		respondOrganizeError(c, "Failed to test mail bot settings", err)
		return
	}
	privateResponse(c)
	response.Success(c, result)
}
