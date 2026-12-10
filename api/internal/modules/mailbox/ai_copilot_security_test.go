package mailbox

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mcp"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
)

func TestZMAIL34_MailboxNarrowedAIChatAndTriageSummaryExcludeOtherMailboxes(t *testing.T) {
	aiGen := &recordingAIGenerator{reply: "Scoped summary reply"}
	svc, repo, _ := newCopilotTestHarness(t, aiGen)
	ctx := context.Background()
	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)

	mbA, err := svc.CreateMailbox(ctx, owner, CreateMailboxInput{
		LocalPart: "alpha", Type: domain.MailboxTypePersonal, OwnerUserID: 1,
	})
	if err != nil {
		t.Fatalf("create mbA: %v", err)
	}
	mbB, err := svc.CreateMailbox(ctx, owner, CreateMailboxInput{
		LocalPart: "beta", Type: domain.MailboxTypeShared,
		Members: []MailboxMemberInput{{UserID: 1, Permission: domain.MailboxPermissionManage}},
	})
	if err != nil {
		t.Fatalf("create mbB: %v", err)
	}
	// Opt in org & mailboxes so AI Chat actually invokes the LLM and we can inspect its prompt.
	repo.triageCfg[10] = domain.MailTriageSettings{
		OrganizationID:  10,
		Enabled:         true,
		DraftEnabled:    true,
		DailyMessageCap: 100,
		Saved:           true,
	}
	_ = repo.SetMailboxTriage(ctx, mbA.ID, true)
	_ = repo.SetMailboxTriage(ctx, mbB.ID, true)
	// Seed 1 older unread action email in mbA, and 28 newer unread action emails in mbB
	// (> briefingSectionLimit=25 so org-wide truncation would crowd out mbA).
	_, _ = repo.CreateMessage(ctx, &domain.MailMessage{
		MailboxID: mbA.ID, Direction: domain.MailDirectionInbound, Status: domain.MailStatusReceived,
		FromAddress: "client@alpha.example", Subject: "Alpha urgent please confirm?",
		TextBody: "Please confirm the Alpha contract?", CreatedAt: svc.now().Add(-2 * time.Hour),
	})
	for i := 0; i < 28; i++ {
		_, _ = repo.CreateMessage(ctx, &domain.MailMessage{
			MailboxID: mbB.ID, Direction: domain.MailDirectionInbound, Status: domain.MailStatusReceived,
			FromAddress: fmt.Sprintf("beta%d@beta.example", i),
			Subject:     fmt.Sprintf("Beta urgent secret topic %d please confirm?", i),
			TextBody:    "Urgent Beta action required?",
			CreatedAt:   svc.now().Add(-time.Duration(i+1) * time.Minute),
		})
	}

	// 1. Narrowed TriageSummary must return counts and items strictly for mbA, with 0 LLM calls.
	aiGen.prompts = nil
	backendA := svc.NewMailToolBackend(owner, &mbA.ID)
	summary, err := backendA.TriageSummary(ctx, mcp.TriageSummaryInput{WindowHours: 24, Limit: 10})
	if err != nil {
		t.Fatalf("TriageSummary(mbA): %v", err)
	}
	if summary.UnreadCount != 1 || summary.UrgentCount != 1 {
		t.Fatalf("TriageSummary(mbA) leaked org-wide counts: unread=%d urgent=%d, want 1/1", summary.UnreadCount, summary.UrgentCount)
	}
	if len(summary.Items) != 1 || !strings.Contains(summary.Items[0].Subject, "Alpha") {
		t.Fatalf("TriageSummary(mbA) items = %+v, want only Alpha item", summary.Items)
	}
	if len(aiGen.prompts) != 0 {
		t.Fatalf("TriageSummary should not invoke LLM headline enrichment, got %d calls", len(aiGen.prompts))
	}

	// 2. Narrowed MailAIChat must pass only mbA's briefing_stats to the LLM and must not call
	// enrichBriefingHeadline with mbB's subjects.
	aiGen.prompts = nil
	_, err = svc.MailAIChat(ctx, owner, MailAIChatInput{
		Message:   "帮我汇总一下这个邮箱的未读和待办",
		MailboxID: &mbA.ID,
	})
	if err != nil {
		t.Fatalf("MailAIChat(mbA): %v", err)
	}
	if len(aiGen.prompts) != 1 {
		t.Fatalf("expected exactly 1 LLM call for MailAIChat (no redundant briefing headline call), got %d", len(aiGen.prompts))
	}
	prompt := aiGen.prompts[0]
	if strings.Contains(prompt, "Beta urgent secret topic") {
		t.Fatalf("narrowed MailAIChat leaked mbB subject into LLM prompt: %s", prompt)
	}
	rawJSON := strings.TrimSuffix(strings.TrimPrefix(prompt, "<mail_data>"), "</mail_data>")
	var parsed struct {
		BriefingStats MailBriefingStats `json:"briefing_stats"`
	}
	if unmarshalErr := json.Unmarshal([]byte(rawJSON), &parsed); unmarshalErr != nil {
		t.Fatalf("unmarshal prompt mail_data: %v", unmarshalErr)
	}
	if parsed.BriefingStats.UnreadTotal != 1 || parsed.BriefingStats.ActionRequiredCount != 1 {
		t.Fatalf("narrowed MailAIChat leaked org-wide briefing_stats: %+v, want 1/1", parsed.BriefingStats)
	}

	// 3. Deterministic briefing reply (no AI generator) must also reflect only mbA's count.
	svc.aiGenerator = nil
	detRes, err := svc.MailAIChat(ctx, owner, MailAIChatInput{
		Message:   "今天有什么重要邮件待办",
		MailboxID: &mbA.ID,
	})
	if err != nil {
		t.Fatalf("deterministic MailAIChat(mbA): %v", err)
	}
	if !strings.Contains(detRes.Reply, "共 1 封未读") || strings.Contains(detRes.Reply, "29") {
		t.Fatalf("deterministic narrowed briefing reply leaked org-wide counts: %q", detRes.Reply)
	}
}

func TestZMAIL07_AIConsentSwitchesEnforcedAcrossBriefingChatAndDrafts(t *testing.T) {
	aiGen := &recordingAIGenerator{reply: "LLM generated text"}
	svc, repo, _ := newCopilotTestHarness(t, aiGen)
	ctx := context.Background()
	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)

	optedInMB, err := svc.CreateMailbox(ctx, owner, CreateMailboxInput{
		LocalPart: "opted-in", Type: domain.MailboxTypePersonal, OwnerUserID: 1,
	})
	if err != nil {
		t.Fatalf("create opted-in mailbox: %v", err)
	}
	optedOutMB, err := svc.CreateMailbox(ctx, owner, CreateMailboxInput{
		LocalPart: "opted-out", Type: domain.MailboxTypeShared,
		Members: []MailboxMemberInput{{UserID: 1, Permission: domain.MailboxPermissionManage}},
	})
	if err != nil {
		t.Fatalf("create opted-out mailbox: %v", err)
	}

	inMsg := &domain.MailMessage{
		MailboxID: optedInMB.ID, Direction: domain.MailDirectionInbound, Status: domain.MailStatusReceived,
		FromAddress: "alice@partner.example", Subject: "Opted-in urgent contract please confirm?",
		TextBody: "Please confirm opted-in contract?", CreatedAt: svc.now().Add(-15 * time.Minute),
	}
	_, _ = repo.CreateMessage(ctx, inMsg)
	outMsg := &domain.MailMessage{
		MailboxID: optedOutMB.ID, Direction: domain.MailDirectionInbound, Status: domain.MailStatusReceived,
		FromAddress: "secret@legal.example", Subject: "CONFIDENTIAL-OPTED-OUT-SUBJECT please confirm?",
		TextBody: "CONFIDENTIAL-OPTED-OUT-BODY please confirm?", CreatedAt: svc.now().Add(-10 * time.Minute),
	}
	_, _ = repo.CreateMessage(ctx, outMsg)

	// 1. Org AI triage is OFF (default): briefing, AI chat, and copilot draft MUST NOT invoke the LLM.
	aiGen.prompts = nil
	briefing, err := svc.GetMailBriefing(ctx, owner, 24)
	if err != nil {
		t.Fatalf("GetMailBriefing (org off): %v", err)
	}
	if briefing.AIPowered || len(aiGen.prompts) != 0 {
		t.Fatalf("briefing bypassed org AI consent switch: ai_powered=%v calls=%d", briefing.AIPowered, len(aiGen.prompts))
	}

	chatRes, err := svc.MailAIChat(ctx, owner, MailAIChatInput{Message: "帮我总结一下最新邮件"})
	if err != nil {
		t.Fatalf("MailAIChat (org off): %v", err)
	}
	if chatRes.AIPowered || len(aiGen.prompts) != 0 {
		t.Fatalf("MailAIChat bypassed org AI consent switch: ai_powered=%v calls=%d", chatRes.AIPowered, len(aiGen.prompts))
	}

	draftRes, err := svc.MailAIChat(ctx, owner, MailAIChatInput{
		Message:   "帮我起草一封回复给 alice",
		MailboxID: &optedInMB.ID,
	})
	if err != nil {
		t.Fatalf("MailAIChat draft (org off): %v", err)
	}
	if draftRes.AIPowered || len(aiGen.prompts) != 0 {
		t.Fatalf("MailAIChat draft bypassed org AI consent switch: ai_powered=%v calls=%d", draftRes.AIPowered, len(aiGen.prompts))
	}

	// 2. Enable org AI triage (Enabled=true, DraftEnabled=false), enable ONLY optedInMB.AITriageEnabled=true.
	repo.triageCfg[10] = domain.MailTriageSettings{
		OrganizationID:  10,
		Enabled:         true,
		DraftEnabled:    false,
		DailyMessageCap: 100,
		Saved:           true,
	}
	_ = repo.SetMailboxTriage(ctx, optedInMB.ID, true)
	_ = repo.SetMailboxTriage(ctx, optedOutMB.ID, false)

	// Briefing LLM prompt must include opted-in subject and NEVER include opted-out subject.
	aiGen.prompts = nil
	briefing, err = svc.GetMailBriefing(ctx, owner, 24)
	if err != nil {
		t.Fatalf("GetMailBriefing (org on): %v", err)
	}
	if !briefing.AIPowered || len(aiGen.prompts) != 1 {
		t.Fatalf("expected AI briefing when org+mailbox opted in, ai_powered=%v calls=%d", briefing.AIPowered, len(aiGen.prompts))
	}
	if strings.Contains(aiGen.prompts[0], "CONFIDENTIAL-OPTED-OUT") {
		t.Fatalf("briefing leaked opted-out mailbox subject to LLM: %s", aiGen.prompts[0])
	}

	// AI Chat across org must exclude opted-out mailbox body/subject from LLM prompt.
	aiGen.prompts = nil
	chatRes, err = svc.MailAIChat(ctx, owner, MailAIChatInput{Message: "有哪些需要确认的邮件"})
	if err != nil {
		t.Fatalf("MailAIChat (mixed consent): %v", err)
	}
	if !chatRes.AIPowered || len(aiGen.prompts) != 1 {
		t.Fatalf("expected AI chat for opted-in mailbox, ai_powered=%v calls=%d", chatRes.AIPowered, len(aiGen.prompts))
	}
	if strings.Contains(aiGen.prompts[0], "CONFIDENTIAL-OPTED-OUT") {
		t.Fatalf("MailAIChat leaked opted-out mailbox content to LLM: %s", aiGen.prompts[0])
	}

	// Narrowed AI Chat on opted-out mailbox must NOT invoke the LLM at all.
	aiGen.prompts = nil
	optOutChat, err := svc.MailAIChat(ctx, owner, MailAIChatInput{
		Message:   "有哪些邮件",
		MailboxID: &optedOutMB.ID,
	})
	if err != nil {
		t.Fatalf("MailAIChat (opted-out mailbox): %v", err)
	}
	if optOutChat.AIPowered || len(aiGen.prompts) != 0 {
		t.Fatalf("narrowed MailAIChat on opted-out mailbox bypassed consent: ai_powered=%v calls=%d", optOutChat.AIPowered, len(aiGen.prompts))
	}

	// DraftEnabled=false -> copilot draft MUST NOT invoke the LLM even on opted-in mailbox.
	aiGen.prompts = nil
	draftNoConsent, err := svc.MailAIChat(ctx, owner, MailAIChatInput{
		Message:   "帮我起草一封回复",
		MailboxID: &optedInMB.ID,
	})
	if err != nil {
		t.Fatalf("MailAIChat draft (DraftEnabled=false): %v", err)
	}
	if draftNoConsent.AIPowered || len(aiGen.prompts) != 0 {
		t.Fatalf("copilot draft bypassed DraftEnabled=false: ai_powered=%v calls=%d", draftNoConsent.AIPowered, len(aiGen.prompts))
	}

	// Enable DraftEnabled=true: opted-out mailbox draft still must NOT call LLM; opted-in DOES.
	cfg := repo.triageCfg[10]
	cfg.DraftEnabled = true
	repo.triageCfg[10] = cfg

	aiGen.prompts = nil
	_, err = svc.NewMailToolBackend(owner, &optedOutMB.ID).DraftReply(ctx, mcp.DraftReplyInput{
		ThreadID: formatScopedID(optedOutMB.ID, outMsg.ID),
	})
	if err != nil {
		t.Fatalf("MCP DraftReply (opted-out mailbox): %v", err)
	}
	if len(aiGen.prompts) != 0 {
		t.Fatalf("MCP DraftReply bypassed mailbox.AITriageEnabled=false: calls=%d", len(aiGen.prompts))
	}

	aiGen.prompts = nil
	draftOK, err := svc.MailAIChat(ctx, owner, MailAIChatInput{
		Message:   "帮我起草一封回复",
		MailboxID: &optedInMB.ID,
	})
	if err != nil {
		t.Fatalf("MailAIChat draft (consented): %v", err)
	}
	if !draftOK.AIPowered || len(aiGen.prompts) != 1 {
		t.Fatalf("expected consented copilot draft to use AI, ai_powered=%v calls=%d", draftOK.AIPowered, len(aiGen.prompts))
	}
	_ = inMsg
}

func TestZMAIL07_AIDailyQuotaAndRateLimitsEnforced(t *testing.T) {
	aiGen := &recordingAIGenerator{reply: "Quota-gated reply"}
	svc, repo, call := newCopilotTestHarness(t, aiGen)
	ctx := context.Background()
	owner := viewerOf(10, 1, domain.OrganizationRoleOwner)

	mb, err := svc.CreateMailbox(ctx, owner, CreateMailboxInput{
		LocalPart: "quota", Type: domain.MailboxTypePersonal, OwnerUserID: 1,
	})
	if err != nil {
		t.Fatalf("create mailbox: %v", err)
	}
	_ = repo.SetMailboxTriage(ctx, mb.ID, true)
	msg := &domain.MailMessage{
		MailboxID: mb.ID, Direction: domain.MailDirectionInbound, Status: domain.MailStatusReceived,
		FromAddress: "customer@example.com", Subject: "Need answer ASAP?",
		TextBody: "Can you reply?", CreatedAt: svc.now().Add(-5 * time.Minute),
	}
	_, _ = repo.CreateMessage(ctx, msg)

	// 1. Daily cap of 2 calls: first 2 AI calls succeed, 3rd falls back / rejects.
	repo.triageCfg[10] = domain.MailTriageSettings{
		OrganizationID:  10,
		Enabled:         true,
		DraftEnabled:    true,
		DailyMessageCap: 2,
		Saved:           true,
	}

	b1, err := svc.GetMailBriefing(ctx, owner, 24)
	if err != nil || !b1.AIPowered {
		t.Fatalf("briefing #1 = %v ai=%v, want AI-powered", err, b1.AIPowered)
	}
	c1, err := svc.MailAIChat(ctx, owner, MailAIChatInput{Message: "总结一下邮件", MailboxID: &mb.ID})
	if err != nil || !c1.AIPowered {
		t.Fatalf("chat #2 = %v ai=%v, want AI-powered", err, c1.AIPowered)
	}
	// Daily quota (2) is now exhausted: briefing & chat fall back to deterministic (0 extra LLM calls),
	// and direct DraftReply returns 429 rate-limited.
	callsBefore := len(aiGen.prompts)
	c2, err := svc.MailAIChat(ctx, owner, MailAIChatInput{Message: "再总结一下", MailboxID: &mb.ID})
	if err != nil {
		t.Fatalf("chat #3 error: %v", err)
	}
	if c2.AIPowered || len(aiGen.prompts) != callsBefore {
		t.Fatalf("chat #3 bypassed daily quota: ai=%v calls=%d->%d", c2.AIPowered, callsBefore, len(aiGen.prompts))
	}
	_, draftErr := svc.DraftReply(ctx, owner, mb.ID, msg.ID)
	if draftErr == nil {
		t.Fatalf("DraftReply bypassed daily quota; expected rate-limit error")
	}

	// 2. Per-user HTTP rate limit on /v1/mail-briefing and /v1/mail-ai-chat returns 429 + Retry-After.
	stores := ratelimit.NewMemoryStores()
	svc.aiLimits = mailAILimits{
		briefingUser: stores.New(ratelimit.Rule{Name: "test_briefing_user", Max: 1, Window: time.Minute}),
		briefingOrg:  stores.New(ratelimit.Rule{Name: "test_briefing_org", Max: 10, Window: time.Minute}),
		chatUser:     stores.New(ratelimit.Rule{Name: "test_chat_user", Max: 1, Window: time.Minute}),
		chatOrg:      stores.New(ratelimit.Rule{Name: "test_chat_org", Max: 10, Window: time.Minute}),
		draftUser:    stores.New(ratelimit.Rule{Name: "test_draft_user", Max: 1, Window: time.Minute}),
		draftOrg:     stores.New(ratelimit.Rule{Name: "test_draft_org", Max: 10, Window: time.Minute}),
	}
	if rec := call(owner, http.MethodGet, "/v1/mail-briefing", nil); rec.Code != http.StatusOK {
		t.Fatalf("first GET /v1/mail-briefing = %d %s", rec.Code, rec.Body.String())
	}
	if rec := call(owner, http.MethodGet, "/v1/mail-briefing", nil); rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("second GET /v1/mail-briefing = %d Retry-After=%q, want 429 + Retry-After", rec.Code, rec.Header().Get("Retry-After"))
	}
	if rec := call(owner, http.MethodPost, "/v1/mail-ai-chat", map[string]any{"message": "hi"}); rec.Code != http.StatusOK {
		t.Fatalf("first POST /v1/mail-ai-chat = %d %s", rec.Code, rec.Body.String())
	}
	if rec := call(owner, http.MethodPost, "/v1/mail-ai-chat", map[string]any{"message": "hi again"}); rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("second POST /v1/mail-ai-chat = %d Retry-After=%q, want 429 + Retry-After", rec.Code, rec.Header().Get("Retry-After"))
	}
}

func TestZMAIL07_AIChatHistoryTurnsAndRunesBounded(t *testing.T) {
	// Rejects > 20 turns (matching Web BFF limit).
	tooMany := make([]MailAIChatTurn, maxAIChatHistoryTurns+1)
	for i := range tooMany {
		tooMany[i] = MailAIChatTurn{Role: "user", Content: "hi"}
	}
	if err := validateMailAIChatInput(&MailAIChatInput{Message: "question", History: tooMany}); err == nil {
		t.Fatalf("expected validation error for >%d history turns", maxAIChatHistoryTurns)
	}

	// Bounds total history runes sent to LLM to maxAIChatHistoryTotalRunes, keeping newest turns.
	bigHistory := make([]MailAIChatTurn, 20)
	for i := range bigHistory {
		bigHistory[i] = MailAIChatTurn{
			Role:    "user",
			Content: fmt.Sprintf("turn-%02d-%s", i, strings.Repeat("x", 900)),
		}
	}
	bounded := boundedMaskedChatHistory(bigHistory)
	totalRunes := 0
	for _, turn := range bounded {
		totalRunes += len([]rune(turn.Content))
	}
	if totalRunes > maxAIChatHistoryTotalRunes {
		t.Fatalf("bounded history total runes = %d, want <= %d", totalRunes, maxAIChatHistoryTotalRunes)
	}
	if len(bounded) == 0 || !strings.HasPrefix(bounded[len(bounded)-1].Content, "turn-19-") {
		t.Fatalf("expected newest turn to be preserved, got %d turns", len(bounded))
	}
}
