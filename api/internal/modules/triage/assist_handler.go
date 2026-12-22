package triage

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/domain"
	httphandler "github.com/fastagi/zmail/api/pkg/handler"
	"github.com/fastagi/zmail/api/pkg/response"
)

// maxAssistBodyBytes bounds summary, translation, and rewrite request bodies.
const maxAssistBodyBytes = 64 * 1024

// MessageAssistRequest names the language a summary or translation is written in.
type MessageAssistRequest struct {
	Language string `json:"language"`
}

// RewriteTextRequest is text being written from a mailbox and what to do with it.
type RewriteTextRequest struct {
	Text         string `json:"text"`
	Action       string `json:"action"`
	Language     string `json:"language"`
	Instructions string `json:"instructions"`
}

// MailSummaryAskDTO is one thing a thread asks of its reader.
type MailSummaryAskDTO struct {
	Text  string  `json:"text"`
	DueAt *string `json:"due_at"`
}

// MailSummaryResponse is a thread summary.
type MailSummaryResponse struct {
	Points         []string            `json:"points"`
	Asks           []MailSummaryAskDTO `json:"asks"`
	QuickReplies   []string            `json:"quick_replies"`
	SourceLanguage string              `json:"source_language"`
}

// MailTranslationResponse is a translated message.
type MailTranslationResponse struct {
	SourceLanguage string `json:"source_language"`
	Subject        string `json:"subject"`
	Body           string `json:"body"`
}

// TextRewriteResponse is rewritten text.
type TextRewriteResponse struct {
	Text string `json:"text"`
}

func (h *Handler) assistPort(c *gin.Context) (domain.MailAssistPort, bool) {
	port, ok := h.service.(domain.MailAssistPort)
	if !ok {
		respondTriageError(c, "AI reading help is not available", fmt.Errorf("%w: no assist port", domain.ErrMailTriageUnavailable))
		return nil, false
	}
	return port, true
}

// bindAssistJSON decodes a required JSON object body of at most maxAssistBodyBytes.
func bindAssistJSON(c *gin.Context, dst any) bool {
	if c.Request == nil || c.Request.Body == nil {
		httphandler.WriteBodyError(c, io.EOF)
		return false
	}
	raw, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, maxAssistBodyBytes))
	if err != nil {
		httphandler.WriteBodyError(c, err)
		return false
	}
	if err := json.NewDecoder(bytes.NewReader(raw)).Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			err = io.ErrUnexpectedEOF
		}
		httphandler.WriteBodyError(c, err)
		return false
	}
	return true
}

// CreateMessageSummary summarizes a message's thread up to it. Nothing is stored.
func (h *Handler) CreateMessageSummary(c *gin.Context) {
	viewer, mailboxID, messageID, ok := messageScope(c)
	if !ok {
		return
	}
	port, ok := h.assistPort(c)
	if !ok {
		return
	}
	var req MessageAssistRequest
	if !bindAssistJSON(c, &req) {
		return
	}
	summary, err := port.SummarizeMessagePort(c.Request.Context(), viewer, mailboxID, messageID, req.Language)
	if err != nil {
		respondTriageError(c, "Failed to summarize the message", err)
		return
	}
	asks := make([]MailSummaryAskDTO, 0, len(summary.Asks))
	for _, ask := range summary.Asks {
		item := MailSummaryAskDTO{Text: ask.Text}
		if ask.DueAt != "" {
			item.DueAt = &ask.DueAt
		}
		asks = append(asks, item)
	}
	privateResponse(c)
	response.Success(c, MailSummaryResponse{
		Points: nonNil(summary.Points), Asks: asks, QuickReplies: nonNil(summary.QuickReplies), SourceLanguage: summary.SourceLanguage,
	})
}

// CreateMessageTranslation translates one message. Nothing is stored.
func (h *Handler) CreateMessageTranslation(c *gin.Context) {
	viewer, mailboxID, messageID, ok := messageScope(c)
	if !ok {
		return
	}
	port, ok := h.assistPort(c)
	if !ok {
		return
	}
	var req MessageAssistRequest
	if !bindAssistJSON(c, &req) {
		return
	}
	translation, err := port.TranslateMessagePort(c.Request.Context(), viewer, mailboxID, messageID, req.Language)
	if err != nil {
		respondTriageError(c, "Failed to translate the message", err)
		return
	}
	privateResponse(c)
	response.Success(c, MailTranslationResponse{SourceLanguage: translation.SourceLanguage, Subject: translation.Subject, Body: translation.Body})
}

// CreateTextRewrite rewrites text being written from a mailbox. Nothing is stored.
func (h *Handler) CreateTextRewrite(c *gin.Context) {
	viewer, ok := organizationScope(c)
	if !ok {
		return
	}
	mailboxID, ok := httphandler.ParseID(c, "mailbox_id")
	if !ok {
		return
	}
	port, ok := h.assistPort(c)
	if !ok {
		return
	}
	var req RewriteTextRequest
	if !bindAssistJSON(c, &req) {
		return
	}
	text, err := port.RewriteTextPort(c.Request.Context(), viewer, mailboxID, domain.MailRewriteInput{
		Text: req.Text, Action: req.Action, Language: req.Language, Instructions: req.Instructions,
	})
	if err != nil {
		respondTriageError(c, "Failed to rewrite the text", err)
		return
	}
	privateResponse(c)
	response.Success(c, TextRewriteResponse{Text: text})
}

func nonNil(items []string) []string {
	if items == nil {
		return []string{}
	}
	return items
}
