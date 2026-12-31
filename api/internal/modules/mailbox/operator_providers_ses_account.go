package mailbox

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	"github.com/fastagi/zmail/api/pkg/response"
)

const (
	operatorSESAccountTimeout = 10 * time.Second

	sesAccountOutcomeOK          = "ok"
	sesAccountOutcomeRejected    = "rejected"
	sesAccountOutcomeUnavailable = "unavailable"
)

type operatorSESSendQuotaResponse struct {
	Max24HourSend   float64 `json:"max_24_hour_send"`
	MaxSendRate     float64 `json:"max_send_rate"`
	SentLast24Hours float64 `json:"sent_last_24_hours"`
}

type operatorSESAccountSummaryResponse struct {
	ProductionAccessEnabled bool                         `json:"production_access_enabled"`
	SendingEnabled          bool                         `json:"sending_enabled"`
	EnforcementStatus       string                       `json:"enforcement_status"`
	SendQuota               operatorSESSendQuotaResponse `json:"send_quota"`
}

type operatorSESAccountResponse struct {
	Region         string                             `json:"region"`
	Outcome        string                             `json:"outcome"`
	ProviderCode   string                             `json:"provider_code"`
	ProviderStatus int                                `json:"provider_status"`
	Account        *operatorSESAccountSummaryResponse `json:"account"`
	CheckedAt      time.Time                          `json:"checked_at"`
}

func (h *OperatorProvidersHandler) sesAccountReader() mailtransport.SESAccountReader {
	if h.newSESAccount != nil {
		return h.newSESAccount(h.mailbox)
	}
	return mailtransport.NewSESAccount(h.mailbox)
}

// SESAccount serves GET /v1/operator/mail-providers/ses-account: the SESv2 GetAccount summary for
// the instance's SES credentials (sandbox or production access, sending paused, enforcement status,
// and the 24-hour quota). Like a test send, the provider's answer is the result: a refusal is a 200
// with outcome "rejected" and a timeout or unreadable answer is outcome "unavailable", both with
// account null. SES without credentials is refused before any network call.
func (h *OperatorProvidersHandler) SESAccount(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	if !h.configured(config.MailboxProviderSES) {
		abortSESNotConfigured(c)
		return
	}
	reader := h.sesAccountReader()
	if reader == nil {
		abortSESNotConfigured(c)
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), operatorSESAccountTimeout)
	defer cancel()
	status, err := reader.GetAccount(ctx)

	resp := operatorSESAccountResponse{Region: h.mailbox.SESRegion, CheckedAt: h.now().UTC()}
	var transportErr *mailtransport.Error
	switch {
	case err == nil:
		resp.Outcome = sesAccountOutcomeOK
		resp.Account = &operatorSESAccountSummaryResponse{
			ProductionAccessEnabled: status.ProductionAccessEnabled,
			SendingEnabled:          status.SendingEnabled,
			EnforcementStatus:       status.EnforcementStatus,
			SendQuota: operatorSESSendQuotaResponse{
				Max24HourSend:   status.SendQuota.Max24HourSend,
				MaxSendRate:     status.SendQuota.MaxSendRate,
				SentLast24Hours: status.SendQuota.SentLast24Hours,
			},
		}
	case errors.Is(err, mailtransport.ErrNotConfigured):
		abortSESNotConfigured(c)
		return
	case errors.As(err, &transportErr) && transportErr.Responded:
		resp.Outcome = sesAccountOutcomeRejected
		resp.ProviderCode = transportErr.Code
		resp.ProviderStatus = transportErr.StatusCode
	default:
		resp.Outcome = sesAccountOutcomeUnavailable
		if transportErr != nil {
			resp.ProviderCode = transportErr.Code
		}
	}
	response.Success(c, resp)
}

func abortSESNotConfigured(c *gin.Context) {
	response.AbortWithCode(c, http.StatusConflict, domain.CodeMailProviderNotConfigured,
		"The ses provider is not configured on this instance")
}
