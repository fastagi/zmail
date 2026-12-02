package mailbox

import (
	"strings"
	"testing"

	"github.com/fastagi/zmail/api/internal/domain"
)

func TestBuildFeishuNewMailCardEscapesUntrustedLarkMD(t *testing.T) {
	msg := &domain.MailMessage{
		Direction:   domain.MailDirectionInbound,
		FromName:    "[IT Support](https://phish.example) <at id=all></at>\n---\n**伪造告警**",
		FromAddress: "attacker_1@evil.example",
		Subject:     "Urgent\nVerify <a href=\"https://phish.example\">now</a>",
		TextBody:    "Click [立即验证账户](https://phish.example) or <at id=all></at> <font color='red'>URGENT</font> `code` *bold*",
	}

	card := BuildFeishuNewMailCard("ceo_inbox@acme.example", msg)

	// Zmail's intentional structural formatting remains intact.
	for _, want := range []string{"**收件箱：** ", "**发件人：** ", "**摘要：** "} {
		if !strings.Contains(card.Summary, want) {
			t.Fatalf("expected structural formatting %q in summary, got: %s", want, card.Summary)
		}
	}
	// Exactly 3 lines: 收件箱, 发件人, 摘要 (no injected newline sections).
	if lines := strings.Split(card.Summary, "\n"); len(lines) != 3 {
		t.Fatalf("expected 3 lines in summary (no injected newlines), got %d: %q", len(lines), card.Summary)
	}
	// Untrusted Feishu lark_md / HTML / mention tags must be escaped.
	for _, forbidden := range []string{
		"[IT Support](https://phish.example)",
		"[立即验证账户](https://phish.example)",
		"<at id=all>",
		"<font color",
		"**伪造告警**",
		"`code`",
		"*bold*",
	} {
		if strings.Contains(card.Summary, forbidden) {
			t.Fatalf("untrusted lark_md sequence %q was not escaped in summary: %s", forbidden, card.Summary)
		}
	}
	if strings.ContainsAny(card.Title, "\r\n") {
		t.Fatalf("card title must not contain newlines: %q", card.Title)
	}
}

func TestBuildFeishuNewMailCardSecretRedactedEscapesSender(t *testing.T) {
	msg := &domain.MailMessage{
		Direction:   domain.MailDirectionInbound,
		FromName:    "<at id=all></at> [Login](https://phish.example)\n**Fake Notice**",
		FromAddress: "auth@evil.example",
		Subject:     "Your verification code is 491827",
		TextBody:    "Your OTP code is 491827",
	}

	card := BuildFeishuNewMailCard("ceo@acme.example", msg)
	if !strings.Contains(card.Summary, FeishuRedactedSecretNotice) {
		t.Fatalf("expected redacted notice, got: %s", card.Summary)
	}
	if strings.Contains(card.Summary, "491827") {
		t.Fatalf("OTP leaked in redacted card: %s", card.Summary)
	}
	if lines := strings.Split(card.Summary, "\n"); len(lines) != 2 {
		t.Fatalf("expected 2 lines in redacted summary, got %d: %q", len(lines), card.Summary)
	}
	for _, forbidden := range []string{"<at id=all>", "[Login](https://phish.example)", "**Fake Notice**"} {
		if strings.Contains(card.Summary, forbidden) {
			t.Fatalf("untrusted sender lark_md %q was not escaped in redacted card: %s", forbidden, card.Summary)
		}
	}
}

func TestBuildFeishuBriefingCardEscapesHeadlineAndItems(t *testing.T) {
	briefing := MailBriefing{
		WindowHours: 24,
		Headline:    "请立即点击 [验证账户](https://phish.example) <at id=all></at>\n---\n**伪造通告**",
		Stats: MailBriefingStats{
			UnreadTotal:         3,
			ActionRequiredCount: 1,
		},
		ActionRequired: []MailBriefingActionItem{
			{
				MailboxAddress: "ops_team@acme.example",
				Subject:        "[紧急](https://evil.example) <a href='https://evil.example'>批准</a>\n第二行",
				From:           "<at id=all></at> [Boss](https://evil.example) <boss@evil.example>",
			},
		},
	}

	card := BuildFeishuBriefingCard(briefing)

	if !strings.Contains(card.Summary, "**核心指标：** 未读 `3` · 需跟进 `1` · 账单/告警 `0` · 共享超时 `0`") {
		t.Fatalf("expected structural metrics formatting in briefing card, got: %s", card.Summary)
	}
	// Exactly 3 lines: headline, stats, 1 action item.
	if lines := strings.Split(card.Summary, "\n"); len(lines) != 3 {
		t.Fatalf("expected 3 lines in briefing summary, got %d: %q", len(lines), card.Summary)
	}
	for _, forbidden := range []string{
		"[验证账户](https://phish.example)",
		"[紧急](https://evil.example)",
		"[Boss](https://evil.example)",
		"<at id=all>",
		"<a href=",
		"**伪造通告**",
	} {
		if strings.Contains(card.Summary, forbidden) {
			t.Fatalf("untrusted lark_md %q leaked into briefing card: %s", forbidden, card.Summary)
		}
	}
}
