package mailbox

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/modules/mailbox/triage"
)

// recordingAssistModel records what reading and writing help sends to the model.
type recordingAssistModel struct {
	recordingTriageModel
	amu          sync.Mutex
	summaries    []triage.SummaryInput
	translations []triage.TranslateInput
	rewrites     []triage.RewriteInput
	summary      triage.SummaryOutput
	translation  triage.TranslateOutput
	rewrite      triage.RewriteOutput
	assistErr    error
}

func (m *recordingAssistModel) Summarize(_ context.Context, input triage.SummaryInput) (triage.SummaryOutput, error) {
	m.amu.Lock()
	defer m.amu.Unlock()
	m.summaries = append(m.summaries, input)
	return m.summary, m.assistErr
}

func (m *recordingAssistModel) Translate(_ context.Context, input triage.TranslateInput) (triage.TranslateOutput, error) {
	m.amu.Lock()
	defer m.amu.Unlock()
	m.translations = append(m.translations, input)
	return m.translation, m.assistErr
}

func (m *recordingAssistModel) Rewrite(_ context.Context, input triage.RewriteInput) (triage.RewriteOutput, error) {
	m.amu.Lock()
	defer m.amu.Unlock()
	m.rewrites = append(m.rewrites, input)
	return m.rewrite, m.assistErr
}

func TestSummaryNeedsViewMasksSecretsAndGatesQuickReplies(t *testing.T) {
	const code = "731902"
	f := newTriageFixture(t)
	ctx := context.Background()
	model := &recordingAssistModel{summary: triage.SummaryOutput{
		Points:       []string{"  Alice asks   to meet ", "Alice asks to meet", ""},
		Asks:         []triage.SummaryAsk{{Text: "Confirm Friday", DueAt: "2026-12-25"}},
		QuickReplies: []string{"Friday works", "Friday works", "Can we do Monday?"},
	}}
	f.service.triageModel = model
	message := f.receiveText(t, f.team, "sum@sender.test", "Meeting", "Your code is "+code+". Can we meet on Friday?")

	if _, err := f.service.SummarizeMessage(ctx, f.b, f.team.ID, message.ID, "en"); !errors.Is(err, ErrTriageUnavailable) {
		t.Fatalf("summary with the organization off err = %v", err)
	}
	f.switchTriage(t, true)
	if _, err := f.service.SummarizeMessage(ctx, f.b, f.team.ID, message.ID, "xx"); err == nil {
		t.Fatal("unknown language was accepted")
	} else if _, ok := asValidationError(err); !ok {
		t.Fatalf("unknown language err = %v", err)
	}
	if _, err := f.service.SummarizeMessage(ctx, f.d, f.team.ID, message.ID, "en"); !errors.Is(err, ErrMailboxNotFound) {
		t.Fatalf("outsider err = %v", err)
	}

	viewOnly, err := f.service.SummarizeMessage(ctx, f.c, f.team.ID, message.ID, "zh-Hans")
	if err != nil {
		t.Fatalf("view-only summary: %v", err)
	}
	if len(viewOnly.QuickReplies) != 0 || model.summaries[0].WithReplies {
		t.Fatalf("view-only member got quick replies: %+v / %+v", viewOnly, model.summaries[0])
	}
	if len(viewOnly.Points) != 1 || viewOnly.Points[0] != "Alice asks to meet" || viewOnly.Asks[0].DueAt != "2026-12-25" {
		t.Fatalf("summary = %+v", viewOnly)
	}
	assertNoSecret(t, model.summaries[0], code)

	sender, err := f.service.SummarizeMessage(ctx, f.b, f.team.ID, message.ID, "en")
	if err != nil {
		t.Fatalf("sender summary: %v", err)
	}
	if len(sender.QuickReplies) != 2 {
		t.Fatalf("quick replies = %+v", sender.QuickReplies)
	}

	model.summary = triage.SummaryOutput{}
	if _, err := f.service.SummarizeMessage(ctx, f.b, f.team.ID, message.ID, "en"); !errors.Is(err, ErrTriageModelFailed) {
		t.Fatalf("empty summary err = %v", err)
	}
	model.assistErr = errors.New("provider down")
	if _, err := f.service.SummarizeMessage(ctx, f.b, f.team.ID, message.ID, "en"); !errors.Is(err, ErrTriageModelFailed) {
		t.Fatalf("failing model err = %v", err)
	}
}

func TestTranslationNeedsViewAndMasksSecrets(t *testing.T) {
	const code = "558201"
	f := newTriageFixture(t)
	ctx := context.Background()
	model := &recordingAssistModel{translation: triage.TranslateOutput{SourceLanguage: "en", Subject: "会议", Body: "我们周五见面可以吗？"}}
	f.service.triageModel = model
	message := f.receiveText(t, f.team, "tr@sender.test", "Meeting", "Your code is "+code+". Can we meet on Friday?")
	f.switchTriage(t, true)

	if _, err := f.service.TranslateMessage(ctx, f.c, f.team.ID, message.ID, ""); err == nil {
		t.Fatal("missing language was accepted")
	}
	translation, err := f.service.TranslateMessage(ctx, f.c, f.team.ID, message.ID, "zh-Hans")
	if err != nil {
		t.Fatalf("translate: %v", err)
	}
	if translation.Body != "我们周五见面可以吗？" || translation.SourceLanguage != "en" || model.translations[0].Language != "zh-Hans" {
		t.Fatalf("translation = %+v, input %+v", translation, model.translations[0])
	}
	assertNoSecret(t, model.translations[0], code)
	if _, err := f.service.TranslateMessage(ctx, f.d, f.team.ID, message.ID, "zh-Hans"); !errors.Is(err, ErrMailboxNotFound) {
		t.Fatalf("outsider err = %v", err)
	}
	model.translation.Body = "  "
	if _, err := f.service.TranslateMessage(ctx, f.c, f.team.ID, message.ID, "zh-Hans"); !errors.Is(err, ErrTriageModelFailed) {
		t.Fatalf("empty translation err = %v", err)
	}
}

func TestRewriteNeedsSendAndValidatesInput(t *testing.T) {
	f := newTriageFixture(t)
	ctx := context.Background()
	model := &recordingAssistModel{rewrite: triage.RewriteOutput{Text: "Shorter text"}}
	f.service.triageModel = model
	f.switchTriage(t, true)

	invalid := []RewriteTextInput{
		{Text: "", Action: "shorter"},
		{Text: "hi", Action: "shout"},
		{Text: "hi", Action: "translate"},
		{Text: "hi", Action: "custom"},
		{Text: strings.Repeat("a", triage.MaxRewriteTextLength+1), Action: "fix"},
	}
	for _, input := range invalid {
		if _, err := f.service.RewriteText(ctx, f.b, f.team.ID, input); err == nil {
			t.Fatalf("%+v was accepted", input)
		} else if _, ok := asValidationError(err); !ok {
			t.Fatalf("%+v err = %v", input, err)
		}
	}
	if _, err := f.service.RewriteText(ctx, f.c, f.team.ID, RewriteTextInput{Text: "hi", Action: "fix"}); !errors.Is(err, domain.ErrPermissionDenied) {
		t.Fatalf("view-only rewrite err = %v", err)
	}
	rewrite, err := f.service.RewriteText(ctx, f.b, f.team.ID, RewriteTextInput{Text: "Please send the key sk-live-abcdef1234567890abcdef now", Action: "translate", Language: "ja"})
	if err != nil {
		t.Fatalf("rewrite: %v", err)
	}
	if rewrite.Text != "Shorter text" || len(model.rewrites) != 1 || model.rewrites[0].Language != "ja" {
		t.Fatalf("rewrite = %+v, inputs %+v", rewrite, model.rewrites)
	}

	if _, err := f.triageRepo().SaveTriageSettings(ctx, domain.MailTriageSettings{
		OrganizationID: accessOrg, Enabled: true, DailyMessageCap: 10, DraftEnabled: false,
	}, f.service.now()); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.RewriteText(ctx, f.b, f.team.ID, RewriteTextInput{Text: "hi", Action: "fix"}); !errors.Is(err, ErrTriageUnavailable) {
		t.Fatalf("rewrite with drafts off err = %v", err)
	}
}

func TestAssistCountsAgainstDailyCap(t *testing.T) {
	f := newTriageFixture(t)
	ctx := context.Background()
	model := &recordingAssistModel{translation: triage.TranslateOutput{Body: "ok"}}
	f.service.triageModel = model
	message := f.receiveText(t, f.team, "cap@sender.test", "Hello", "Hello there")
	if _, err := f.triageRepo().SaveTriageSettings(ctx, domain.MailTriageSettings{
		OrganizationID: accessOrg, Enabled: true, DailyMessageCap: 1, DraftEnabled: true,
	}, f.service.now()); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.TranslateMessage(ctx, f.b, f.team.ID, message.ID, "en"); err != nil {
		t.Fatalf("first call: %v", err)
	}
	if _, err := f.service.TranslateMessage(ctx, f.b, f.team.ID, message.ID, "en"); !errors.Is(err, domain.ErrMailAIRateLimited) {
		t.Fatalf("past cap err = %v", err)
	}
	if len(model.translations) != 1 {
		t.Fatalf("model called %d times", len(model.translations))
	}
}

func TestFakeModelOffersReadingHelp(t *testing.T) {
	f := newTriageFixture(t)
	ctx := context.Background()
	message := f.receiveText(t, f.team, "fake@sender.test", "合同截止", "请在 2026-12-25 前确认合同。")
	f.switchTriage(t, true)
	summary, err := f.service.SummarizeMessage(ctx, f.b, f.team.ID, message.ID, "zh-Hans")
	if err != nil || len(summary.Points) == 0 || len(summary.QuickReplies) == 0 || summary.Asks[0].DueAt != "2026-12-25" || summary.SourceLanguage != "zh-Hans" {
		t.Fatalf("fake summary = %+v, %v", summary, err)
	}
	if translation, err := f.service.TranslateMessage(ctx, f.b, f.team.ID, message.ID, "en"); err != nil || !strings.HasPrefix(translation.Body, "[en]") {
		t.Fatalf("fake translation = %+v, %v", translation, err)
	}
}
