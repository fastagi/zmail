package mailbox

import (
	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/pkg/response"
)

// GetMailBriefingRequest binds optional query parameters for GET /v1/mail-briefing.
type GetMailBriefingRequest struct {
	WindowHours int `form:"window_hours" binding:"omitempty,min=1,max=168"`
}

// GetMailBriefing returns the Chief-of-Staff executive briefing across the viewer's readable mailboxes.
func (h *Handler) GetMailBriefing(c *gin.Context) {
	viewer, ok := organizationScope(c)
	if !ok {
		return
	}
	var req GetMailBriefingRequest
	if !bindValidatedQuery(c, &req) {
		return
	}
	window := req.WindowHours
	if window == 0 {
		window = DefaultBriefingWindowHours
	}
	briefing, err := h.service.GetMailBriefing(c.Request.Context(), viewer, window)
	if err != nil {
		respondOrganizeError(c, "Failed to build mail briefing", err)
		return
	}
	privateResponse(c)
	response.Success(c, briefing)
}
