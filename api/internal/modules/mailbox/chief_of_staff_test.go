package mailbox

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/capabilities/ai"
	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mcp"
	"github.com/fastagi/zmail/api/internal/infra/router"
	"github.com/fastagi/zmail/api/internal/modules/mailbox/triage"
	"github.com/fastagi/zmail/api/pkg/response"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return fn(r)
}

type recordingAIGenerator struct {
	prompts []string
	reply   string
}

func (g *recordingAIGenerator) GenerateText(_ context.Context, req *ai.TextRequest) (*ai.TextResponse, error) {
	g.prompts = append(g.prompts, req.Input)
	return &ai.TextResponse{
		Provider: "gemini",
		Model:    "gemini-2.5-flash",
		Text:     g.reply,
	}, nil
}

type inMemoryCopilotRepo struct {
	*fakeRepository
	botRows     map[[2]uint]domain.MailBotSettings
	triageCfg   map[uint]domain.MailTriageSettings
	triageRows  map[uint]*domain.MailTriage
	triageUsage map[uint]struct {
		day   string
		count int
	}
}

func newInMemoryCopilotRepo() *inMemoryCopilotRepo {
	return &inMemoryCopilotRepo{
		fakeRepository: &fakeRepository{
			organizationCreatedAt: map[uint]time.Time{},
			sendPolicies:          map[uint]domain.OrganizationSendPolicy{},
			mailboxes:             map[uint]*domain.Mailbox{},
			members:               map[[2]uint]*domain.MailboxMember{},
			reads:                 map[[2]uint]time.Time{},
			messages:              map[uint]*domain.MailMessage{},
			events:                map[uint][]domain.MailEvent{},
			attachments:           map[uint][]domain.MailAttachment{},
			templates:             map[uint]*domain.MailTemplate{},
		},
		botRows:    map[[2]uint]domain.MailBotSettings{},
		triageCfg:  map[uint]domain.MailTriageSettings{},
		triageRows: map[uint]*domain.MailTriage{},
		triageUsage: map[uint]struct {
			day   string
			count int
		}{},
	}
}

func (r *inMemoryCopilotRepo) FindMailBotSettings(_ context.Context, orgID, userID uint) (domain.MailBotSettings, error) {
	if row, ok := r.botRows[[2]uint{orgID, userID}]; ok {
		return row, nil
	}
	return domain.DefaultMailBotSettings(orgID, userID), nil
}

func (r *inMemoryCopilotRepo) SaveMailBotSettings(_ context.Context, settings domain.MailBotSettings, now time.Time) (domain.MailBotSettings, error) {
	settings.ID = 1
	settings.Saved = true
	if settings.CreatedAt.IsZero() {
		settings.CreatedAt = now
	}
	settings.UpdatedAt = now
	r.botRows[[2]uint{settings.OrganizationID, settings.UserID}] = settings
	return settings, nil
}

// MailTriageRepository seam for unit tests without PostgreSQL.
func (r *inMemoryCopilotRepo) FindTriageSettings(_ context.Context, orgID uint) (domain.MailTriageSettings, error) {
	if s, ok := r.triageCfg[orgID]; ok {
		return s, nil
	}
	return domain.MailTriageSettings{OrganizationID: orgID, DailyMessageCap: 500}, nil
}

func (r *inMemoryCopilotRepo) SaveTriageSettings(_ context.Context, s domain.MailTriageSettings, now time.Time) (domain.MailTriageSettings, error) {
	s.Saved = true
	s.UpdatedAt = now
	r.triageCfg[s.OrganizationID] = s
	return s, nil
}

func (r *inMemoryCopilotRepo) SetMailboxTriage(_ context.Context, mailboxID uint, enabled bool) error {
	if mb, ok := r.mailboxes[mailboxID]; ok {
		mb.AITriageEnabled = enabled
	}
	return nil
}

func (r *inMemoryCopilotRepo) StopMailboxTriage(_ context.Context, mailboxID uint) error {
	return r.SetMailboxTriage(context.Background(), mailboxID, false)
}

func (r *inMemoryCopilotRepo) EnqueueTriage(_ context.Context, _, _ uint, _ time.Time) (bool, error) {
	return true, nil
}

func (r *inMemoryCopilotRepo) ClaimTriage(_ context.Context, _ time.Time, _ int) ([]domain.MailTriageClaim, error) {
	return nil, nil
}

func (r *inMemoryCopilotRepo) ReserveTriageCall(_ context.Context, orgID uint, limit int, now time.Time) (bool, error) {
	cfg, ok := r.triageCfg[orgID]
	if !ok || !cfg.Enabled || limit <= 0 {
		return false, nil
	}
	day := now.UTC().Format("2006-01-02")
	entry := r.triageUsage[orgID]
	if entry.day != day {
		entry.day = day
		entry.count = 0
	}
	if entry.count >= limit {
		return false, nil
	}
	entry.count++
	r.triageUsage[orgID] = entry
	return true, nil
}

func (r *inMemoryCopilotRepo) SaveTriage(_ context.Context, t domain.MailTriage) error {
	copied := t
	r.triageRows[t.MessageID] = &copied
	return nil
}

func (r *inMemoryCopilotRepo) OverrideTriage(_ context.Context, o domain.MailTriageOverride) (*domain.MailTriage, error) {
	row := &domain.MailTriage{
		MessageID: o.MessageID,
		MailboxID: o.MailboxID,
		Category:  o.Category,
		DueAt:     o.DueAt,
		Source:    domain.MailTriageSourceManual,
		Status:    domain.MailTriageDone,
	}
	r.triageRows[o.MessageID] = row
	return row, nil
}

func (r *inMemoryCopilotRepo) FindTriage(_ context.Context, messageID uint) (*domain.MailTriage, error) {
	return r.triageRows[messageID], nil
}

func (r *inMemoryCopilotRepo) ListTriage(_ context.Context, ids []uint) (map[uint]*domain.MailTriage, error) {
	out := map[uint]*domain.MailTriage{}
	for _, id := range ids {
		if row, ok := r.triageRows[id]; ok && row.Visible() {
			out[id] = row
		}
	}
	return out, nil
}

func (r *inMemoryCopilotRepo) RecentTriageExamples(_ context.Context, _ uint, _ int) ([]domain.MailTriageExample, error) {
	return nil, nil
}

func (r *inMemoryCopilotRepo) CountTriage(_ context.Context, _ uint, _ []uint) (domain.MailTriageCounts, error) {
	return domain.MailTriageCounts{}, nil
}

// MailOrganizeRepository seam for unit tests without PostgreSQL.
func (r *inMemoryCopilotRepo) LockFolder(context.Context, uint, uint) (*domain.MailFolder, error) {
	return nil, ErrMailFolderNotFound
}
func (r *inMemoryCopilotRepo) LockLabels(context.Context, uint, []uint) ([]*domain.MailLabel, error) {
	return nil, nil
}
func (r *inMemoryCopilotRepo) LockMessages(_ context.Context, mailboxID uint, ids []uint) ([]*domain.MailMessage, error) {
	var found []*domain.MailMessage
	for _, id := range ids {
		if msg, ok := r.messages[id]; ok && msg.MailboxID == mailboxID {
			found = append(found, msg)
		}
	}
	return found, nil
}
func (r *inMemoryCopilotRepo) ApplyMessageChange(_ context.Context, ids []uint, membershipID uint, change domain.MailMessageChange, now time.Time) error {
	for _, id := range ids {
		msg, ok := r.messages[id]
		if !ok {
			continue
		}
		if change.Placement != nil {
			msg.Placement = *change.Placement
		}
		if change.Read != nil {
			if *change.Read {
				r.reads[[2]uint{membershipID, id}] = now
			} else {
				delete(r.reads, [2]uint{membershipID, id})
			}
		}
	}
	return nil
}
func (r *inMemoryCopilotRepo) DeleteTrashedMessages(context.Context, uint, []uint) (int, error) {
	return 0, nil
}
func (r *inMemoryCopilotRepo) PurgeExpiredTrash(context.Context, time.Time, int) (int, error) {
	return 0, nil
}
func (r *inMemoryCopilotRepo) ListThreads(context.Context, uint, uint, domain.MailMessageFilter) ([]domain.MailThreadSummary, int64, error) {
	return nil, 0, nil
}
func (r *inMemoryCopilotRepo) MessageCounts(context.Context, uint, uint) (domain.MailMessageCounts, error) {
	return domain.MailMessageCounts{}, nil
}
func (r *inMemoryCopilotRepo) ListFolders(context.Context, uint) ([]*domain.MailFolder, error) {
	return nil, nil
}
func (r *inMemoryCopilotRepo) CountFolders(context.Context, uint) (int64, error) { return 0, nil }
func (r *inMemoryCopilotRepo) CreateFolder(context.Context, *domain.MailFolder, int) error {
	return nil
}
func (r *inMemoryCopilotRepo) RenameFolder(context.Context, uint, uint, string) (*domain.MailFolder, error) {
	return nil, nil
}
func (r *inMemoryCopilotRepo) DeleteFolder(context.Context, uint, uint) error { return nil }
func (r *inMemoryCopilotRepo) ListLabels(context.Context, uint) ([]*domain.MailLabel, error) {
	return nil, nil
}
func (r *inMemoryCopilotRepo) CountLabels(context.Context, uint) (int64, error)          { return 0, nil }
func (r *inMemoryCopilotRepo) CreateLabel(context.Context, *domain.MailLabel, int) error { return nil }
func (r *inMemoryCopilotRepo) UpdateLabel(context.Context, *domain.MailLabel) error      { return nil }
func (r *inMemoryCopilotRepo) DeleteLabel(context.Context, uint, uint) error             { return nil }
func (r *inMemoryCopilotRepo) ThreadMessages(_ context.Context, mailboxID, threadID, _ uint) ([]*domain.MailMessage, error) {
	var out []*domain.MailMessage
	for _, msg := range r.messages {
		if msg.MailboxID == mailboxID && (msg.ThreadID == threadID || msg.ID == threadID) {
			out = append(out, msg)
		}
	}
	slices.SortFunc(out, func(a, b *domain.MailMessage) int { return a.CreatedAt.Compare(b.CreatedAt) })
	return out, nil
}

func newCopilotTestHarness(t *testing.T, aiGen triage.TextGenerator) (*service, *inMemoryCopilotRepo, func(domain.OrganizationContext, string, string, any) *httptest.ResponseRecorder) {
	t.Helper()
	repo := newInMemoryCopilotRepo()
	memberships := &fakeMemberships{managers: []uint{1}}
	settings := Settings{
		Domain:              "acme.test",
		DailySendLimit:      200,
		MaxMailboxes:        50,
		SecretEncryptionKey: "0123456789abcdef0123456789abcdef",
		Triage:              config.AITriageConfig{Provider: config.AITriageProviderFake, DailyCap: 200},
	}
	svc := NewService(repo, memberships, nil, nil, nil, repo, nil, nil, nil, &fakeTransport{}, &fakeNotifier{}, settings, nil, nil, nil, nil)
	if aiGen != nil {
		svc.aiGenerator = aiGen
		svc.aiProvider = "gemini"
		svc.aiModelName = "gemini-2.5-flash"
	}
	fixedNow := time.Date(2026, 11, 27, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return fixedNow }

	call := func(viewer domain.OrganizationContext, method, path string, payload any) *httptest.ResponseRecorder {
		gin.SetMode(gin.TestMode)
		engine := gin.New()
		root := router.New(engine)
		root.MiddlewareGroup("auth", func(c *gin.Context) { c.Next() })
		root.MiddlewareGroup("api_key", func(c *gin.Context) { c.Next() })
		root.MiddlewareGroup("organization_context", func(c *gin.Context) {
			c.Request = c.Request.WithContext(domain.WithOrganizationContext(c.Request.Context(), viewer))
			c.Next()
		})
		h := NewHandler(svc)
		response.DefaultErrorMapper.Register(domain.ErrPermissionDenied, http.StatusForbidden, domain.CodePermissionDenied)
		response.DefaultErrorMapper.Register(domain.ErrInvalidInput, http.StatusBadRequest, domain.CodeInvalidInput)
		response.DefaultErrorMapper.Register(domain.ErrServiceUnavailable, http.StatusServiceUnavailable, domain.CodeServiceUnavailable)
		h.RegisterErrorMappings(response.DefaultErrorMapper)
		h.RegisterRoutes(root.Prefix("/v1"))
		engine.POST("/v1/mailboxes/:mailbox_id/messages/:message_id/reply-drafts", func(c *gin.Context) {
			c.Request = c.Request.WithContext(domain.WithOrganizationContext(c.Request.Context(), viewer))
			h.CreateReplyDraft(c)
		})

		var bodyReader *bytes.Reader
		if payload == nil {
			bodyReader = bytes.NewReader(nil)
		} else {
			raw, _ := json.Marshal(payload)
			bodyReader = bytes.NewReader(raw)
		}
		req := httptest.NewRequest(method, path, bodyReader)
		if payload != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		return rec
	}
	return svc, repo, call
}

func TestReplyDraftToneAndInstructionsWithSecretMasking(t *testing.T) {
	svc, repo, call := newCopilotTestHarness(t, nil)
	ctx := context.Background()
	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)

	mb, err := svc.CreateMailbox(ctx, owner, CreateMailboxInput{
		LocalPart: "founder", Type: domain.MailboxTypePersonal, OwnerUserID: 1,
	})
	if err != nil {
		t.Fatalf("CreateMailbox: %v", err)
	}
	_, _ = repo.SaveTriageSettings(ctx, domain.MailTriageSettings{
		OrganizationID: 10, Enabled: true, DailyMessageCap: 100, DraftEnabled: true,
	}, svc.now())

	msg := &domain.MailMessage{
		MailboxID:   mb.ID,
		Direction:   domain.MailDirectionInbound,
		Status:      domain.MailStatusReceived,
		FromAddress: "partner@client.com",
		Subject:     "Q4 Partnership Proposal",
		TextBody:    "Can we finalize the contract this week?",
		CreatedAt:   svc.now().Add(-time.Hour),
	}
	_, _ = repo.CreateMessage(ctx, msg)

	// 1. Empty body still succeeds (100% backwards compatible)
	rec := call(owner, http.MethodPost, "/v1/mailboxes/1/messages/2/reply-drafts", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("empty body draft status = %d, body = %s", rec.Code, rec.Body.String())
	}

	// 2. Tone + instructions with OTP code -> masked in output and tailored to decline
	rec = call(owner, http.MethodPost, "/v1/mailboxes/1/messages/2/reply-drafts", map[string]any{
		"tone":         "decline",
		"instructions": "Politely defer to Q1; my verification code is 739182",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("decline draft status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "739182") || !strings.Contains(rec.Body.String(), "respectfully decline") {
		t.Fatalf("unexpected draft body: %s", rec.Body.String())
	}

	// 3. Invalid tone -> 422
	rec = call(owner, http.MethodPost, "/v1/mailboxes/1/messages/2/reply-drafts", map[string]any{
		"tone": "hostile",
	})
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("invalid tone status = %d, want 422", rec.Code)
	}
}

func TestBotSettingsAndFeishuSecretRedaction(t *testing.T) {
	var feishuPayloads []map[string]any
	svc, repo, call := newCopilotTestHarness(t, nil)
	// Exercise real AES-GCM secret encryption and HTTP Feishu sender via RoundTripper seam.
	svc.feishuSender = &httpFeishuBotSender{
		client: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				var p map[string]any
				_ = json.NewDecoder(r.Body).Decode(&p)
				feishuPayloads = append(feishuPayloads, p)
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     make(http.Header),
					Body:       io.NopCloser(strings.NewReader(`{"code":0,"msg":"success"}`)),
				}, nil
			}),
		},
	}

	ctx := context.Background()
	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)

	mb, _ := svc.CreateMailbox(ctx, owner, CreateMailboxInput{
		LocalPart: "ceo", Type: domain.MailboxTypePersonal, OwnerUserID: 1,
	})
	// Seed an inbound OTP/magic-link email to verify strict Feishu redaction.
	_, _ = repo.CreateMessage(ctx, &domain.MailMessage{
		MailboxID:   mb.ID,
		Direction:   domain.MailDirectionInbound,
		Status:      domain.MailStatusReceived,
		FromName:    "GitHub",
		FromAddress: "noreply@github.com",
		Subject:     "Your GitHub verification code is 491827",
		TextBody:    "Your verification code is 491827 or sign in via https://github.com/login/magic?token=supersecret999",
		CreatedAt:   svc.now().Add(-10 * time.Minute),
	})

	// 1. GET defaults
	rec := call(owner, http.MethodGet, "/v1/mail-bot-settings", nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"morning_brief_time":"09:30"`) {
		t.Fatalf("GET bot settings = %d %s", rec.Code, rec.Body.String())
	}

	// 2. Reject non-localhost http URL
	rec = call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"feishu_webhook_url": "http://open.feishu.cn/open-apis/bot/v2/hook/abc12345",
	})
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 for insecure external http webhook, got %d", rec.Code)
	}

	// 3. Save https webhook + signing secret (encrypted at rest!)
	secret := "feishu-signing-secret-xyz"
	rec = call(owner, http.MethodPut, "/v1/mail-bot-settings", map[string]any{
		"enabled":            true,
		"feishu_webhook_url": "https://open.feishu.cn/open-apis/bot/v2/hook/abcd9876",
		"feishu_secret":      secret,
		"filter_mode":        "important_only",
		"dnd_start":          "23:00",
		"dnd_end":            "08:00",
		"timezone":           "Asia/Shanghai",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT bot settings = %d %s", rec.Code, rec.Body.String())
	}
	storedRow := repo.botRows[[2]uint{10, 1}]
	if strings.Contains(storedRow.EncryptedFeishuWebhook, "abcd9876") || strings.Contains(storedRow.EncryptedFeishuSecret, secret) {
		t.Fatalf("secrets were not encrypted at rest: %+v", storedRow)
	}
	if !strings.Contains(rec.Body.String(), `"has_feishu_secret":true`) || strings.Contains(rec.Body.String(), secret) {
		t.Fatalf("response leaked or missed secret metadata: %s", rec.Body.String())
	}

	// 4. Test new_mail push -> must verify Feishu HMAC signature AND strict OTP/magic-link redaction!
	rec = call(owner, http.MethodPost, "/v1/mail-bot-settings/test", map[string]any{"kind": "new_mail"})
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"delivered":true`) {
		t.Fatalf("POST bot test = %d %s", rec.Code, rec.Body.String())
	}
	if len(feishuPayloads) != 1 {
		t.Fatalf("expected 1 Feishu webhook delivery, got %d", len(feishuPayloads))
	}
	rawDelivered, _ := json.Marshal(feishuPayloads[0])
	deliveredStr := string(rawDelivered)
	if strings.Contains(deliveredStr, "491827") || strings.Contains(deliveredStr, "supersecret999") {
		t.Fatalf("CRITICAL: raw OTP or magic link leaked to Feishu payload: %s", deliveredStr)
	}
	if !strings.Contains(deliveredStr, FeishuRedactedSecretNotice) {
		t.Fatalf("expected redacted notice in Feishu card, got: %s", deliveredStr)
	}
	ts, _ := feishuPayloads[0]["timestamp"].(string)
	gotSign, _ := feishuPayloads[0]["sign"].(string)
	if ts == "" || gotSign != computeFeishuSign(ts, secret) {
		t.Fatalf("invalid Feishu HMAC signature: ts=%q sign=%q", ts, gotSign)
	}
}

func TestExecutiveBriefingAndAIChatCopilotPermissions(t *testing.T) {
	aiGen := &recordingAIGenerator{
		reply: "今日共有 1 封客户待办、1 封 Stripe 账单，且客服共享邮箱有 1 个会话已超时 6 小时。",
	}
	svc, repo, call := newCopilotTestHarness(t, aiGen)
	ctx := context.Background()
	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)
	viewMember := viewerOf(10, 2, domain.OrganizationRoleMember)
	outsider := viewerOf(10, 3, domain.OrganizationRoleMember)
	otherOrgOwner := viewerOf(20, 9, domain.OrganizationRoleOwner)

	// Shared mailbox where user 1 has manage (view+send+organize) and user 2 has view-only.
	sharedMB, err := svc.CreateMailbox(ctx, owner, CreateMailboxInput{
		LocalPart:   "customer-care",
		DisplayName: "Customer Care",
		Type:        domain.MailboxTypeShared,
		Members: []MailboxMemberInput{
			{UserID: 1, Permission: domain.MailboxPermissionManage},
			{UserID: 2, Permission: domain.MailboxPermissionView},
		},
	})
	if err != nil {
		t.Fatalf("CreateMailbox shared: %v", err)
	}
	privateMB, err := svc.CreateMailbox(ctx, owner, CreateMailboxInput{
		LocalPart: "ceo-private", Type: domain.MailboxTypePersonal, OwnerUserID: 1,
	})
	if err != nil {
		t.Fatalf("CreateMailbox private: %v", err)
	}
	otherOrgMB, err := svc.CreateMailbox(ctx, otherOrgOwner, CreateMailboxInput{
		LocalPart: "org20-desk", Type: domain.MailboxTypePersonal, OwnerUserID: 9,
	})
	if err != nil {
		t.Fatalf("CreateMailbox otherOrg: %v", err)
	}

	// Opt Org 10 and its mailboxes into AI triage & reply drafts for this opted-in copilot flow.
	repo.triageCfg[10] = domain.MailTriageSettings{
		OrganizationID:  10,
		Enabled:         true,
		DraftEnabled:    true,
		DailyMessageCap: 500,
		Saved:           true,
	}
	_ = repo.SetMailboxTriage(ctx, sharedMB.ID, true)
	_ = repo.SetMailboxTriage(ctx, privateMB.ID, true)

	overdueMsg := &domain.MailMessage{
		MailboxID:   sharedMB.ID,
		Direction:   domain.MailDirectionInbound,
		Status:      domain.MailStatusReceived,
		FromName:    "VIP Customer",
		FromAddress: "vip@customer.io",
		Subject:     "Urgent: Can you confirm SLA terms?",
		TextBody:    "Can you confirm SLA terms before tomorrow? Login code 651902.",
		CreatedAt:   svc.now().Add(-6 * time.Hour),
	}
	_, _ = repo.CreateMessage(ctx, overdueMsg)

	billMsg := &domain.MailMessage{
		MailboxID:   sharedMB.ID,
		Direction:   domain.MailDirectionInbound,
		Status:      domain.MailStatusReceived,
		FromName:    "Stripe",
		FromAddress: "receipts@stripe.com",
		Subject:     "Invoice #INV-2026-11 ($499.00)",
		TextBody:    "Your monthly Stripe invoice receipt for $499.00 is attached.",
		CreatedAt:   svc.now().Add(-2 * time.Hour),
	}
	_, _ = repo.CreateMessage(ctx, billMsg)

	promoMsg := &domain.MailMessage{
		MailboxID:   sharedMB.ID,
		Direction:   domain.MailDirectionInbound,
		Status:      domain.MailStatusReceived,
		FromAddress: "newsletter@promo.example",
		Subject:     "Weekly Marketing Digest",
		TextBody:    "Click here to unsubscribe from our marketing newsletter.",
		CreatedAt:   svc.now().Add(-1 * time.Hour),
	}
	_, _ = repo.CreateMessage(ctx, promoMsg)

	_, _ = repo.CreateMessage(ctx, &domain.MailMessage{
		MailboxID:   privateMB.ID,
		Direction:   domain.MailDirectionInbound,
		Status:      domain.MailStatusReceived,
		FromAddress: "board@investors.test",
		Subject:     "Board Term Sheet Question?",
		TextBody:    "Confidential term sheet?",
		CreatedAt:   svc.now().Add(-30 * time.Minute),
	})
	_, _ = repo.CreateMessage(ctx, &domain.MailMessage{
		MailboxID:   otherOrgMB.ID,
		Direction:   domain.MailDirectionInbound,
		Status:      domain.MailStatusReceived,
		FromAddress: "leak@otherorg.test",
		Subject:     "Other Org Alert Failed?",
		TextBody:    "Should never cross tenant boundary?",
		CreatedAt:   svc.now().Add(-30 * time.Minute),
	})

	rec := call(viewMember, http.MethodGet, "/v1/mail-briefing?window_hours=24", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET briefing = %d %s", rec.Code, rec.Body.String())
	}
	var briefEnv struct {
		Data MailBriefing `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &briefEnv)
	b := briefEnv.Data
	if !b.AIPowered || b.Stats.ActionRequiredCount != 1 || b.Stats.BillsAndAlertsCount != 1 ||
		b.Stats.OverdueSharedCount != 1 || b.Stats.NoiseFilteredCount != 1 {
		t.Fatalf("unexpected briefing stats for viewMember: %+v", b)
	}
	if strings.Contains(rec.Body.String(), "Board Term Sheet") || strings.Contains(rec.Body.String(), "Other Org") || strings.Contains(rec.Body.String(), "651902") {
		t.Fatalf("briefing leaked private/other-org data or raw OTP: %s", rec.Body.String())
	}
	if len(b.SharedMailboxHealth) != 1 || b.SharedMailboxHealth[0].OverdueCount != 1 || b.SharedMailboxHealth[0].OldestUnrepliedMinutes != 360 {
		t.Fatalf("unexpected shared mailbox health: %+v", b.SharedMailboxHealth)
	}

	aiGen.prompts = nil
	rec = call(viewMember, http.MethodPost, "/v1/mail-ai-chat", map[string]any{
		"message": "帮我查看 Stripe 账单邮件",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("chat search = %d %s", rec.Code, rec.Body.String())
	}
	var chatEnv struct {
		Data MailAIChatResult `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &chatEnv)
	if len(chatEnv.Data.Citations) == 0 || chatEnv.Data.Citations[0].MessageID != billMsg.ID {
		t.Fatalf("expected Stripe bill citation, got %+v", chatEnv.Data)
	}
	for _, p := range aiGen.prompts {
		if strings.Contains(p, "651902") || strings.Contains(p, "Board Term Sheet") {
			t.Fatalf("AI prompt leaked secret or inaccessible mailbox: %s", p)
		}
	}

	// View-only member cannot propose suggested_draft (needs send -> 403)
	rec = call(viewMember, http.MethodPost, "/v1/mail-ai-chat", map[string]any{
		"message":    "帮我起草一封回复给 VIP Customer",
		"mailbox_id": sharedMB.ID,
	})
	if rec.Code != http.StatusForbidden {
		t.Fatalf("viewMember draft chat status = %d, want 403", rec.Code)
	}

	rec = call(owner, http.MethodPost, "/v1/mail-ai-chat", map[string]any{
		"message":    "帮我起草一封回复给 VIP Customer",
		"mailbox_id": sharedMB.ID,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("owner draft chat = %d %s", rec.Code, rec.Body.String())
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &chatEnv)
	if chatEnv.Data.SuggestedDraft == nil || chatEnv.Data.SuggestedDraft.ReplyToMessageID != overdueMsg.ID || chatEnv.Data.SuggestedDraft.To != "vip@customer.io" {
		t.Fatalf("unexpected suggested_draft: %+v", chatEnv.Data.SuggestedDraft)
	}

	// Archive preview & confirm permission checks
	if rec = call(outsider, http.MethodPost, "/v1/mail-ai-chat", map[string]any{"message": "批量归档促销通知邮件", "mailbox_id": sharedMB.ID}); rec.Code != http.StatusNotFound {
		t.Fatalf("outsider archive preview = %d, want 404", rec.Code)
	}
	if rec = call(viewMember, http.MethodPost, "/v1/mail-ai-chat", map[string]any{"message": "批量归档促销通知邮件", "mailbox_id": sharedMB.ID}); rec.Code != http.StatusForbidden {
		t.Fatalf("viewMember archive preview = %d, want 403", rec.Code)
	}

	rec = call(owner, http.MethodPost, "/v1/mail-ai-chat", map[string]any{
		"message":    "批量归档促销通知邮件",
		"mailbox_id": sharedMB.ID,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("owner archive preview = %d %s", rec.Code, rec.Body.String())
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &chatEnv)
	if chatEnv.Data.ActionPreview == nil || chatEnv.Data.ActionPreview.Count != 1 || chatEnv.Data.ActionPreview.Items[0].MessageID != promoMsg.ID {
		t.Fatalf("unexpected action_preview: %+v", chatEnv.Data.ActionPreview)
	}
	if repo.messages[promoMsg.ID].Placement == domain.MailPlacementArchive {
		t.Fatal("dry-run preview must NOT archive message before confirmation")
	}

	confirmPayload := map[string]any{
		"confirm_action": map[string]any{
			"type": "archive_messages",
			"items": []map[string]any{
				{"mailbox_id": sharedMB.ID, "message_id": promoMsg.ID},
			},
		},
	}
	if rec = call(viewMember, http.MethodPost, "/v1/mail-ai-chat", confirmPayload); rec.Code != http.StatusForbidden {
		t.Fatalf("viewMember confirm archive = %d, want 403", rec.Code)
	}
	rec = call(owner, http.MethodPost, "/v1/mail-ai-chat", confirmPayload)
	if rec.Code != http.StatusOK {
		t.Fatalf("owner confirm archive = %d %s", rec.Code, rec.Body.String())
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &chatEnv)
	if chatEnv.Data.ActionApplied == nil || chatEnv.Data.ActionApplied.AppliedCount != 1 || repo.messages[promoMsg.ID].Placement != domain.MailPlacementArchive {
		t.Fatalf("confirm_action did not archive message: %+v placement=%q", chatEnv.Data.ActionApplied, repo.messages[promoMsg.ID].Placement)
	}

	tools := mcp.MailTools(svc.NewMailToolBackend(owner, &sharedMB.ID))
	if len(tools) != 6 {
		t.Fatalf("expected 6 MCP mail tools, got %d", len(tools))
	}
	out, err := tools[0].Handle(ctx, json.RawMessage(`{"query":"Stripe"}`))
	if err != nil {
		t.Fatalf("MCP search_mail tool error: %v", err)
	}
	searchOut, ok := out.(mcp.SearchMailOutput)
	if !ok || searchOut.Total != 1 {
		t.Fatalf("unexpected MCP search_mail output: %+v", out)
	}
}
