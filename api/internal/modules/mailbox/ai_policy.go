package mailbox

import (
	"context"
	"fmt"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
)

const (
	ruleMailAIBriefingUser = "mail_ai_briefing_user"
	ruleMailAIBriefingOrg  = "mail_ai_briefing_org"
	ruleMailAIChatUser     = "mail_ai_chat_user"
	ruleMailAIChatOrg      = "mail_ai_chat_org"
	ruleMailAIDraftUser    = "mail_ai_draft_user"
	ruleMailAIDraftOrg     = "mail_ai_draft_org"
	ruleMailAIAssistUser   = "mail_ai_assist_user"
	ruleMailAIAssistOrg    = "mail_ai_assist_org"

	mailAIBriefingUserPerMinute = 15
	mailAIBriefingOrgPerMinute  = 90
	mailAIChatUserPerMinute     = 20
	mailAIChatOrgPerMinute      = 120
	mailAIDraftUserPerMinute    = 15
	mailAIDraftOrgPerMinute     = 90
	mailAIAssistUserPerMinute   = 30
	mailAIAssistOrgPerMinute    = 180
)

type mailAILimits struct {
	briefingUser ratelimit.Store
	briefingOrg  ratelimit.Store
	chatUser     ratelimit.Store
	chatOrg      ratelimit.Store
	draftUser    ratelimit.Store
	draftOrg     ratelimit.Store
	assistUser   ratelimit.Store
	assistOrg    ratelimit.Store
}

func newMailAILimits(stores *ratelimit.Stores) mailAILimits {
	if stores == nil {
		stores = ratelimit.NewMemoryStores()
	}
	return mailAILimits{
		briefingUser: stores.New(ratelimit.Rule{Name: ruleMailAIBriefingUser, Max: mailAIBriefingUserPerMinute, Window: time.Minute}),
		briefingOrg:  stores.New(ratelimit.Rule{Name: ruleMailAIBriefingOrg, Max: mailAIBriefingOrgPerMinute, Window: time.Minute}),
		chatUser:     stores.New(ratelimit.Rule{Name: ruleMailAIChatUser, Max: mailAIChatUserPerMinute, Window: time.Minute}),
		chatOrg:      stores.New(ratelimit.Rule{Name: ruleMailAIChatOrg, Max: mailAIChatOrgPerMinute, Window: time.Minute}),
		draftUser:    stores.New(ratelimit.Rule{Name: ruleMailAIDraftUser, Max: mailAIDraftUserPerMinute, Window: time.Minute}),
		draftOrg:     stores.New(ratelimit.Rule{Name: ruleMailAIDraftOrg, Max: mailAIDraftOrgPerMinute, Window: time.Minute}),
		assistUser:   stores.New(ratelimit.Rule{Name: ruleMailAIAssistUser, Max: mailAIAssistUserPerMinute, Window: time.Minute}),
		assistOrg:    stores.New(ratelimit.Rule{Name: ruleMailAIAssistOrg, Max: mailAIAssistOrgPerMinute, Window: time.Minute}),
	}
}

func takeDualAIRateLimit(ctx context.Context, userStore, orgStore ratelimit.Store, viewer domain.OrganizationContext) error {
	if userStore != nil {
		allowed, _, resetAt := userStore.Take(ctx, fmt.Sprintf("user:%d", viewer.UserID))
		if !allowed {
			return &RetryAfterError{Err: domain.ErrMailAIRateLimited, RetryAfter: time.Until(resetAt)}
		}
	}
	if orgStore != nil {
		allowed, _, resetAt := orgStore.Take(ctx, fmt.Sprintf("organization:%d", viewer.OrganizationID))
		if !allowed {
			return &RetryAfterError{Err: domain.ErrMailAIRateLimited, RetryAfter: time.Until(resetAt)}
		}
	}
	return nil
}

func (s *service) takeBriefingRate(ctx context.Context, viewer domain.OrganizationContext) error {
	return takeDualAIRateLimit(ctx, s.aiLimits.briefingUser, s.aiLimits.briefingOrg, viewer)
}

func (s *service) takeAIChatRate(ctx context.Context, viewer domain.OrganizationContext) error {
	return takeDualAIRateLimit(ctx, s.aiLimits.chatUser, s.aiLimits.chatOrg, viewer)
}

func (s *service) takeReplyDraftRate(ctx context.Context, viewer domain.OrganizationContext) error {
	return takeDualAIRateLimit(ctx, s.aiLimits.draftUser, s.aiLimits.draftOrg, viewer)
}

// orgAISettings checks whether the organization has opted into AI mail features.
// Failing closed when s.triage is nil prevents sending tenant mail to third-party LLMs
// without persisted organization consent.
func (s *service) orgAISettings(ctx context.Context, organizationID uint) (domain.MailTriageSettings, bool, error) {
	if s.triage == nil {
		return domain.MailTriageSettings{}, false, nil
	}
	settings, err := s.triage.FindTriageSettings(ctx, organizationID)
	if err != nil {
		return domain.MailTriageSettings{}, false, err
	}
	if !settings.Enabled {
		return settings, false, nil
	}
	return settings, true, nil
}

// reserveDailyAICall atomically consumes one call from the organization's UTC-day AI budget.
func (s *service) reserveDailyAICall(ctx context.Context, settings domain.MailTriageSettings) (bool, error) {
	if s.triage == nil || !settings.Enabled {
		return false, nil
	}
	limit := settings.DailyMessageCap
	if instanceCap := s.settings.Triage.DailyCap; instanceCap > 0 && (limit <= 0 || instanceCap < limit) {
		limit = instanceCap
	}
	if limit <= 0 {
		return false, nil
	}
	return s.triage.ReserveTriageCall(ctx, settings.OrganizationID, limit, s.now().UTC())
}

func untilNextUTCDay(now time.Time) time.Duration {
	utc := now.UTC()
	next := time.Date(utc.Year(), utc.Month(), utc.Day()+1, 0, 0, 0, 0, time.UTC)
	d := next.Sub(utc)
	if d < time.Second {
		return time.Second
	}
	return d
}
