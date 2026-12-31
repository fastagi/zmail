package triage

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/fastagi/zmail/api/internal/domain"
)

type fakeAssistPort struct {
	fakeTriagePort
	lastLanguage string
	lastRewrite  domain.MailRewriteInput
}

func (f *fakeAssistPort) SummarizeMessagePort(_ context.Context, _ domain.OrganizationContext, _, _ uint, language string) (domain.MailSummary, error) {
	f.lastLanguage = language
	if f.err != nil {
		return domain.MailSummary{}, f.err
	}
	return domain.MailSummary{Points: []string{"Alice asks to meet"}, Asks: []domain.MailSummaryAsk{{Text: "Confirm", DueAt: "2026-12-25"}, {Text: "Reply"}}, SourceLanguage: "en"}, nil
}

func (f *fakeAssistPort) TranslateMessagePort(_ context.Context, _ domain.OrganizationContext, _, _ uint, language string) (domain.MailTranslation, error) {
	f.lastLanguage = language
	return domain.MailTranslation{SourceLanguage: "en", Subject: "会议", Body: "周五见"}, f.err
}

func (f *fakeAssistPort) RewriteTextPort(_ context.Context, _ domain.OrganizationContext, _ uint, input domain.MailRewriteInput) (string, error) {
	f.lastRewrite = input
	return "Shorter", f.err
}

func postJSON(t *testing.T, handler http.Handler, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func TestAssistHandlersShapeResponses(t *testing.T) {
	port := &fakeAssistPort{}
	engine := newTriageTestRouter(t, port)

	rec := postJSON(t, engine, "/v1/mailboxes/3/messages/7/summaries", `{"language":"zh-Hans"}`)
	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("summary: %d %s", rec.Code, rec.Body.String())
	}
	var summary struct {
		Data MailSummaryResponse `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &summary); err != nil {
		t.Fatal(err)
	}
	if port.lastLanguage != "zh-Hans" || len(summary.Data.Asks) != 2 || summary.Data.Asks[0].DueAt == nil || summary.Data.Asks[1].DueAt != nil || summary.Data.QuickReplies == nil {
		t.Fatalf("summary = %+v (language %q)", summary.Data, port.lastLanguage)
	}

	rec = postJSON(t, engine, "/v1/mailboxes/3/messages/7/translations", `{"language":"en"}`)
	if rec.Code != http.StatusOK || !bytes.Contains(rec.Body.Bytes(), []byte(`"body":"周五见"`)) {
		t.Fatalf("translation: %d %s", rec.Code, rec.Body.String())
	}

	rec = postJSON(t, engine, "/v1/mailboxes/3/text-rewrites", `{"text":"hello there","action":"shorter"}`)
	if rec.Code != http.StatusOK || port.lastRewrite.Action != "shorter" || !bytes.Contains(rec.Body.Bytes(), []byte(`"text":"Shorter"`)) {
		t.Fatalf("rewrite: %d %s", rec.Code, rec.Body.String())
	}
}

func TestAssistHandlersRejectBadBodiesAndMapErrors(t *testing.T) {
	port := &fakeAssistPort{}
	engine := newTriageTestRouter(t, port)
	if rec := postJSON(t, engine, "/v1/mailboxes/3/messages/7/summaries", ``); rec.Code != http.StatusBadRequest {
		t.Fatalf("empty body: %d", rec.Code)
	}
	if rec := postJSON(t, engine, "/v1/mailboxes/3/text-rewrites", `{"text":"`+strings.Repeat("a", maxAssistBodyBytes)+`"}`); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized body: %d", rec.Code)
	}
	port.err = domain.ErrMailTriageUnavailable
	if rec := postJSON(t, engine, "/v1/mailboxes/3/messages/7/translations", `{"language":"en"}`); rec.Code != http.StatusConflict {
		t.Fatalf("unavailable: %d", rec.Code)
	}
	port.err = domain.ErrMailTriageModelFailed
	if rec := postJSON(t, engine, "/v1/mailboxes/3/messages/7/summaries", `{"language":"en"}`); rec.Code != http.StatusBadGateway {
		t.Fatalf("model failed: %d", rec.Code)
	}

	plain := newTriageTestRouter(t, &fakeTriagePort{})
	if rec := postJSON(t, plain, "/v1/mailboxes/3/text-rewrites", `{"text":"hi","action":"fix"}`); rec.Code != http.StatusConflict {
		t.Fatalf("port without assist: %d", rec.Code)
	}
}
