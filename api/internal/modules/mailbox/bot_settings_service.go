package mailbox

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
	auditstarter "github.com/fastagi/zmail/api/internal/modules/audit"
)

const (
	botCipherPrefixProd  = "enc:v1:"
	ruleMailBotTest      = "mail_bot_settings_test"
	mailBotTestPerMinute = 5
)

// ErrMailBotTestRateLimited means a member exceeded the per-minute limit on test bot pushes.
var ErrMailBotTestRateLimited = errors.New("too many bot webhook test requests")

func newMailBotTestLimit(stores *ratelimit.Stores) ratelimit.Store {
	if stores == nil {
		stores = ratelimit.NewMemoryStores()
	}
	return stores.New(ratelimit.Rule{
		Name: ruleMailBotTest, Max: mailBotTestPerMinute, Window: time.Minute,
	})
}

func (s *service) takeBotTest(ctx context.Context, viewer domain.OrganizationContext) error {
	if s.botTestLimits == nil {
		return nil
	}
	allowed, _, resetAt := s.botTestLimits.Take(ctx, "user:"+strconv.FormatUint(uint64(viewer.UserID), 10))
	if allowed {
		return nil
	}
	return &RetryAfterError{Err: ErrMailBotTestRateLimited, RetryAfter: time.Until(resetAt)}
}

var (
	hhmmPattern       = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)
	validBotFilters   = []string{"important_only", "all", "urgent_only", "action_required"}
	validBotTestKinds = []string{"briefing", "new_mail"}
)

// BotSettingsService manages per-member Feishu / WhatsApp bot preferences and test pushes.
type BotSettingsService interface {
	GetMailBotSettings(ctx context.Context, viewer domain.OrganizationContext) (domain.MailBotSettings, error)
	UpdateMailBotSettings(ctx context.Context, viewer domain.OrganizationContext, input UpdateMailBotSettingsInput) (domain.MailBotSettings, error)
	TestMailBotSettings(ctx context.Context, viewer domain.OrganizationContext, kind string) (MailBotTestResult, error)
}

// UpdateMailBotSettingsInput carries partial or full updates to a member's bot preferences.
// Nil pointer fields preserve the stored value; an empty string on webhook/secret clears it.
type UpdateMailBotSettingsInput struct {
	Enabled            *bool
	FeishuWebhookURL   *string
	FeishuSecret       *string
	WhatsAppWebhookURL *string
	FilterMode         *string
	DNDEnabled         *bool
	DNDStart           *string
	DNDEnd             *string
	Timezone           *string
	MorningBriefTime   *string
	EveningBriefTime   *string
}

// MailBotTestResult reports whether a test card was delivered to Feishu plus its rendered preview.
type MailBotTestResult struct {
	Delivered   bool              `json:"delivered"`
	PreviewCard FeishuCardPreview `json:"preview_card"`
}

func (s *service) botSettingsStore() (domain.MailBotSettingsRepository, error) {
	if s.botSettings == nil {
		return nil, domain.ErrServiceUnavailable
	}
	return s.botSettings, nil
}

func (s *service) GetMailBotSettings(ctx context.Context, viewer domain.OrganizationContext) (domain.MailBotSettings, error) {
	store, err := s.botSettingsStore()
	if err != nil {
		return domain.MailBotSettings{}, err
	}
	return store.FindMailBotSettings(ctx, viewer.OrganizationID, viewer.UserID)
}

func (s *service) UpdateMailBotSettings(
	ctx context.Context,
	viewer domain.OrganizationContext,
	input UpdateMailBotSettingsInput,
) (domain.MailBotSettings, error) {
	store, err := s.botSettingsStore()
	if err != nil {
		return domain.MailBotSettings{}, err
	}
	current, err := store.FindMailBotSettings(ctx, viewer.OrganizationID, viewer.UserID)
	if err != nil {
		return domain.MailBotSettings{}, err
	}
	next := current
	next.OrganizationID = viewer.OrganizationID
	next.UserID = viewer.UserID

	invalid := &ValidationError{}

	if input.Enabled != nil {
		next.Enabled = *input.Enabled
	}
	if input.DNDEnabled != nil {
		next.DNDEnabled = *input.DNDEnabled
	}
	if input.FeishuWebhookURL != nil {
		rawWebhook := strings.TrimSpace(*input.FeishuWebhookURL)
		switch {
		case rawWebhook == "":
			next.EncryptedFeishuWebhook = ""
			next.FeishuWebhookMasked = ""
		case current.FeishuWebhookMasked != "" && rawWebhook == current.FeishuWebhookMasked:
			// Client echoed back the masked display value; keep existing encrypted webhook.
		default:
			if !validateFeishuWebhookURL(rawWebhook) {
				invalid.add("feishu_webhook_url", "must be a valid Feishu/Lark HTTPS bot webhook URL (open.feishu.cn or open.larksuite.com under /open-apis/bot/v2/hook/)")
			} else {
				sealed, sealErr := s.sealBotSecret(rawWebhook)
				if sealErr != nil {
					return domain.MailBotSettings{}, sealErr
				}
				next.EncryptedFeishuWebhook = sealed
				next.FeishuWebhookMasked = maskWebhookURL(rawWebhook)
			}
		}
	}
	if input.FeishuSecret != nil {
		rawSecret := strings.TrimSpace(*input.FeishuSecret)
		if rawSecret == "" {
			next.EncryptedFeishuSecret = ""
		} else {
			sealed, sealErr := s.sealBotSecret(rawSecret)
			if sealErr != nil {
				return domain.MailBotSettings{}, sealErr
			}
			next.EncryptedFeishuSecret = sealed
		}
	}
	if input.WhatsAppWebhookURL != nil {
		rawWA := strings.TrimSpace(*input.WhatsAppWebhookURL)
		switch {
		case rawWA == "":
			next.EncryptedWhatsAppWebhook = ""
			next.WhatsAppWebhookMasked = ""
		case current.WhatsAppWebhookMasked != "" && rawWA == current.WhatsAppWebhookMasked:
			// Client echoed back the masked display value; keep existing encrypted webhook.
		case len(rawWA) > 1024:
			invalid.add("whatsapp_webhook_url", "must be at most 1024 characters")
		case !validateWhatsAppWebhookURL(rawWA):
			invalid.add("whatsapp_webhook_url", "must be a valid public HTTPS webhook URL")
		default:
			sealed, sealErr := s.sealBotSecret(rawWA)
			if sealErr != nil {
				return domain.MailBotSettings{}, sealErr
			}
			next.EncryptedWhatsAppWebhook = sealed
			next.WhatsAppWebhookMasked = maskWebhookURL(rawWA)
		}
	}
	if input.FilterMode != nil {
		mode := strings.ToLower(strings.TrimSpace(*input.FilterMode))
		if mode == "" {
			mode = domain.DefaultMailBotFilterMode
		}
		if !slices.Contains(validBotFilters, mode) {
			invalid.add("filter_mode", "must be one of: important_only, all, urgent_only, action_required")
		} else {
			next.FilterMode = mode
		}
	}
	if input.DNDStart != nil {
		if v, ok := normalizeHHMM(*input.DNDStart, domain.DefaultMailBotDNDStart); !ok {
			invalid.add("dnd_start", "must be HH:MM in 24-hour format")
		} else {
			next.DNDStart = v
		}
	}
	if input.DNDEnd != nil {
		if v, ok := normalizeHHMM(*input.DNDEnd, domain.DefaultMailBotDNDEnd); !ok {
			invalid.add("dnd_end", "must be HH:MM in 24-hour format")
		} else {
			next.DNDEnd = v
		}
	}
	if input.MorningBriefTime != nil {
		if v, ok := normalizeHHMM(*input.MorningBriefTime, domain.DefaultMailBotMorningBriefTime); !ok {
			invalid.add("morning_brief_time", "must be HH:MM in 24-hour format")
		} else {
			next.MorningBriefTime = v
		}
	}
	if input.EveningBriefTime != nil {
		if v, ok := normalizeHHMM(*input.EveningBriefTime, domain.DefaultMailBotEveningBriefTime); !ok {
			invalid.add("evening_brief_time", "must be HH:MM in 24-hour format")
		} else {
			next.EveningBriefTime = v
		}
	}
	if input.Timezone != nil {
		tz := strings.TrimSpace(*input.Timezone)
		if tz == "" {
			tz = domain.DefaultMailBotTimezone
		}
		if len(tz) > 64 {
			invalid.add("timezone", "must be at most 64 characters")
		} else if _, tzErr := time.LoadLocation(tz); tzErr != nil {
			invalid.add("timezone", "must be a valid IANA timezone such as Asia/Shanghai or UTC")
		} else {
			next.Timezone = tz
		}
	}
	if orNilErr := invalid.orNil(); orNilErr != nil {
		return domain.MailBotSettings{}, orNilErr
	}

	saved, err := store.SaveMailBotSettings(ctx, next, s.now().UTC())
	if err != nil {
		return domain.MailBotSettings{}, err
	}
	s.auditChange(ctx, auditstarter.Change{
		Action: "update", Resource: "mail_bot_settings", TargetType: "user", TargetID: uintText(viewer.UserID),
		Result: domain.AuditResultSuccess,
		Changes: map[string]domain.AuditValueChange{
			"enabled":     {Before: current.Enabled, After: saved.Enabled},
			"filter_mode": {Before: current.FilterMode, After: saved.FilterMode},
		},
	})
	return saved, nil
}

func (s *service) TestMailBotSettings(ctx context.Context, viewer domain.OrganizationContext, kind string) (MailBotTestResult, error) {
	store, err := s.botSettingsStore()
	if err != nil {
		return MailBotTestResult{}, err
	}
	normalizedKind := strings.ToLower(strings.TrimSpace(kind))
	if normalizedKind == "" {
		normalizedKind = "briefing"
	}
	if !slices.Contains(validBotTestKinds, normalizedKind) {
		invalid := &ValidationError{}
		invalid.add("kind", "must be briefing or new_mail")
		return MailBotTestResult{}, invalid
	}
	if takeBotTestErr := s.takeBotTest(ctx, viewer); takeBotTestErr != nil {
		return MailBotTestResult{}, takeBotTestErr
	}

	settings, err := store.FindMailBotSettings(ctx, viewer.OrganizationID, viewer.UserID)
	if err != nil {
		return MailBotTestResult{}, err
	}

	var card FeishuCard
	switch normalizedKind {
	case "briefing":
		briefing, briefErr := s.GetMailBriefing(ctx, viewer, DefaultBriefingWindowHours)
		if briefErr != nil {
			return MailBotTestResult{}, briefErr
		}
		card = BuildFeishuBriefingCard(briefing)
	case "new_mail":
		addr, msg := s.latestReadableInboundForTest(ctx, viewer)
		card = BuildFeishuNewMailCard(addr, msg)
	}

	preview := FeishuCardPreview{Title: card.Title, Summary: card.Summary}
	if !settings.HasFeishuWebhook() {
		return MailBotTestResult{Delivered: false, PreviewCard: preview}, nil
	}

	webhookURL, err := s.openBotSecret(settings.EncryptedFeishuWebhook)
	if err != nil {
		return MailBotTestResult{}, err
	}
	secret := ""
	if settings.HasFeishuSecret() {
		if secret, err = s.openBotSecret(settings.EncryptedFeishuSecret); err != nil {
			return MailBotTestResult{}, err
		}
	}

	now := s.now().UTC()
	sender := s.feishuSender
	if sender == nil {
		sender = newHTTPFeishuBotSender()
	}
	if err := sender.SendCard(ctx, webhookURL, secret, card, now); err != nil {
		return MailBotTestResult{}, err
	}

	if normalizedKind == "briefing" {
		settings.LastBriefSentAt = &now
		if _, saveErr := store.SaveMailBotSettings(ctx, settings, now); saveErr != nil {
			slog.WarnContext(ctx, "could not record delivery of the mail bot test briefing")
		}
	}
	return MailBotTestResult{Delivered: true, PreviewCard: preview}, nil
}

func (s *service) latestReadableInboundForTest(ctx context.Context, viewer domain.OrganizationContext) (string, *domain.MailMessage) {
	messages, _, err := s.ListLog(ctx, viewer, domain.MailLogFilter{
		Direction: domain.MailDirectionInbound,
		Page:      1,
		PerPage:   1,
	})
	if err == nil && len(messages) > 0 {
		full, findErr := s.repo.FindMessage(ctx, messages[0].MailboxID, messages[0].ID)
		if findErr == nil {
			return messages[0].MailboxAddress, full
		}
		return messages[0].MailboxAddress, messages[0]
	}
	return "inbox@" + s.Domain(), &domain.MailMessage{
		Direction:   domain.MailDirectionInbound,
		FromName:    "Zmail Chief of Staff",
		FromAddress: "copilot@" + s.Domain(),
		Subject:     "\u98de\u4e66\u63a8\u9001\u8fde\u901a\u6027\u6d4b\u8bd5",
		TextBody:    "\u606d\u559c\uff01Zmail \u98de\u4e66\u673a\u5668\u4eba\u5df2\u6210\u529f\u8fde\u63a5\uff0c\u91cd\u8981\u90ae\u4ef6\u4e0e\u65e9\u665a\u7b80\u62a5\u5c06\u6309\u60a8\u7684\u514d\u6253\u6270\u89c4\u5219\u9001\u8fbe\u3002",
	}
}

func (s *service) sealBotSecret(plaintext string) (string, error) {
	if s.encryptor == nil {
		return "", fmt.Errorf("%w: MAILBOX_SECRET_ENCRYPTION_KEY is required", domain.ErrServiceUnavailable)
	}
	cipher, err := s.encryptor.Encrypt([]byte(plaintext))
	if err != nil {
		return "", err
	}
	return botCipherPrefixProd + base64.StdEncoding.EncodeToString(cipher), nil
}

func (s *service) openBotSecret(stored string) (string, error) {
	if s.encryptor == nil {
		return "", fmt.Errorf("%w: encryption key missing", domain.ErrServiceUnavailable)
	}
	if strings.HasPrefix(stored, botCipherPrefixProd) {
		raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(stored, botCipherPrefixProd))
		if err != nil {
			return "", fmt.Errorf("%w: unreadable bot secret", domain.ErrServiceUnavailable)
		}
		plain, err := s.encryptor.Decrypt(raw)
		if err != nil {
			return "", fmt.Errorf("%w: unreadable bot secret", domain.ErrServiceUnavailable)
		}
		return string(plain), nil
	}
	if plain, err := s.encryptor.DecryptString(stored); err == nil {
		return plain, nil
	}
	return "", fmt.Errorf("%w: unreadable bot secret", domain.ErrServiceUnavailable)
}

func maskWebhookURL(raw string) string {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Host == "" {
		return "****"
	}
	path := strings.Trim(parsed.Path, "/")
	tail := ""
	if len(path) >= 4 {
		tail = path[len(path)-4:]
	}
	masked := fmt.Sprintf("%s://%s/.../****%s", strings.ToLower(parsed.Scheme), strings.ToLower(parsed.Host), tail)
	if len(masked) > 255 {
		masked = masked[:255]
	}
	return masked
}

func normalizeHHMM(raw, defaultValue string) (string, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return defaultValue, true
	}
	if !hhmmPattern.MatchString(trimmed) {
		return "", false
	}
	return trimmed, true
}
