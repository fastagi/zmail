package mailbox

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mcp"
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
	if err := json.Unmarshal([]byte(rawJSON), &parsed); err != nil {
		t.Fatalf("unmarshal prompt mail_data: %v", err)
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
