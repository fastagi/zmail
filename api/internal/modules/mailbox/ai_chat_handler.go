package mailbox

import (
	"github.com/gin-gonic/gin"

	httphandler "github.com/fastagi/zmail/api/pkg/handler"
	"github.com/fastagi/zmail/api/pkg/response"
)

// MailAIChatRequest is the HTTP request body for POST /v1/mail-ai-chat.
type MailAIChatRequest struct {
	Message       string                    `json:"message"`
	History       []MailAIChatTurn          `json:"history"`
	MailboxID     *uint                     `json:"mailbox_id"`
	ConfirmAction *MailAIChatConfirmInput   `json:"confirm_action"`
}

// MailAIChat handles conversational mailbox Q&A, citation search, draft proposals, and confirmed batch actions.
func (h *Handler) MailAIChat(c *gin.Context) {
	viewer, ok := organizationScope(c)
	if !ok {
		return
	}
	var req MailAIChatRequest
	if !httphandler.BindJSON(c, &req) {
		return
	}
	result, err := h.service.MailAIChat(c.Request.Context(), viewer, MailAIChatInput{
		Message:       req.Message,
		History:       req.History,
		MailboxID:     req.MailboxID,
		ConfirmAction: req.ConfirmAction,
	})
	if err != nil {
		respondOrganizeError(c, "Failed to process AI mail chat", err)
		return
	}
	privateResponse(c)
	response.Success(c, result)
}
