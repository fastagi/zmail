package mailbox

import (
	"errors"
	"math"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	handler "github.com/fastagi/zmail/api/pkg/handler"
	"github.com/fastagi/zmail/api/pkg/response"
)

// sesConnectionBodyLimit bounds the connect request: two credentials, a region, and a name.
const sesConnectionBodyLimit = 2048

// ConnectSESConnectionRequest connects or rotates the organization's own Amazon SES account.
type ConnectSESConnectionRequest struct {
	AccessKeyID      string `json:"access_key_id" binding:"required,max=128"`
	SecretAccessKey  string `json:"secret_access_key" binding:"required,max=128"`
	Region           string `json:"region" binding:"required,max=32"`
	ConfigurationSet string `json:"configuration_set" binding:"omitempty,max=64"`
}

// SESConnectionResponse is the masked public shape of an organization's SES connection. The
// secret access key is never returned, and the access key ID only masked.
type SESConnectionResponse struct {
	ID                string    `json:"id"`
	Region            string    `json:"region"`
	AccessKeyIDMasked string    `json:"access_key_id_masked"`
	ConfigurationSet  string    `json:"configuration_set"`
	SendingEnabled    bool      `json:"sending_enabled"`
	ProductionAccess  bool      `json:"production_access"`
	EnforcementStatus string    `json:"enforcement_status"`
	Max24HourSend     float64   `json:"max_24_hour_send"`
	MaxSendRate       float64   `json:"max_send_rate"`
	VerifiedAt        time.Time `json:"verified_at"`
	CreatedAt         time.Time `json:"created_at"`
	UpdatedAt         time.Time `json:"updated_at"`
}

// SESConnectionEnvelope wraps the connection, null when the organization has none.
type SESConnectionEnvelope struct {
	Connection *SESConnectionResponse `json:"connection"`
}

func toSESConnectionEnvelope(row *SESConnection) SESConnectionEnvelope {
	if row == nil {
		return SESConnectionEnvelope{}
	}
	return SESConnectionEnvelope{Connection: &SESConnectionResponse{
		ID: row.ID, Region: row.Region, AccessKeyIDMasked: row.MaskedAccessKeyID(), ConfigurationSet: row.ConfigurationSet,
		SendingEnabled: row.SendingEnabled, ProductionAccess: row.ProductionAccess, EnforcementStatus: row.EnforcementStatus,
		Max24HourSend: row.Max24HourSend, MaxSendRate: row.MaxSendRate,
		VerifiedAt: row.VerifiedAt, CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt,
	}}
}

// respondSESConnectionError answers a connection failure, with Retry-After when rate limited and
// the failing field when the input is invalid.
func respondSESConnectionError(c *gin.Context, failure string, err error) {
	var field *sesConnectionFieldError
	if errors.As(err, &field) {
		response.ValidationFailed(c, map[string][]string{field.Field: {field.Error()}})
		return
	}
	var retry *RetryAfterError
	if errors.As(err, &retry) {
		c.Header("Retry-After", strconv.Itoa(max(1, int(math.Ceil(retry.RetryAfter.Seconds())))))
	}
	response.HandleError(c, failure, err)
}

// GetSESConnection returns the masked connection of the organization, or null.
func (h *Handler) GetSESConnection(c *gin.Context) {
	org, ok := managerScope(c)
	if !ok {
		return
	}
	privateResponse(c)
	row, err := h.domains.GetSESConnection(c.Request.Context(), org.OrganizationID)
	if err != nil {
		respondSESConnectionError(c, "Failed to load Amazon SES connection", err)
		return
	}
	response.Success(c, toSESConnectionEnvelope(row))
}

// ConnectSESConnection verifies and stores the organization's own SES credentials.
func (h *Handler) ConnectSESConnection(c *gin.Context) {
	org, ok := managerScope(c)
	if !ok {
		return
	}
	privateResponse(c)
	var req ConnectSESConnectionRequest
	if !handler.BindJSON(c, &req) {
		return
	}
	row, err := h.domains.ConnectSESConnection(c.Request.Context(), org.OrganizationID, org.UserID, SESConnectionInput{
		AccessKeyID: req.AccessKeyID, SecretAccessKey: req.SecretAccessKey, Region: req.Region, ConfigurationSet: req.ConfigurationSet,
	})
	if err != nil {
		respondSESConnectionError(c, "Failed to connect Amazon SES", err)
		return
	}
	response.Success(c, toSESConnectionEnvelope(row))
}

// CheckSESConnection reads the account again with the stored credentials.
func (h *Handler) CheckSESConnection(c *gin.Context) {
	org, ok := managerScope(c)
	if !ok {
		return
	}
	privateResponse(c)
	row, err := h.domains.CheckSESConnection(c.Request.Context(), org.OrganizationID)
	if err != nil {
		respondSESConnectionError(c, "Failed to check Amazon SES connection", err)
		return
	}
	response.Success(c, toSESConnectionEnvelope(row))
}

// DisconnectSESConnection deletes the connection once no domain is bound to it.
func (h *Handler) DisconnectSESConnection(c *gin.Context) {
	org, ok := managerScope(c)
	if !ok {
		return
	}
	privateResponse(c)
	if err := h.domains.DisconnectSESConnection(c.Request.Context(), org.OrganizationID); err != nil {
		respondSESConnectionError(c, "Failed to disconnect Amazon SES", err)
		return
	}
	response.NoContent(c)
}

// BindMailDomainSESConnection sends a domain's mail through the organization's SES account.
func (h *Handler) BindMailDomainSESConnection(c *gin.Context) {
	org, ok := managerScope(c)
	if !ok {
		return
	}
	id, ok := handler.ParseID(c, "domain_id")
	if !ok {
		return
	}
	privateResponse(c)
	mailDomain, err := h.domains.BindDomainSESConnection(c.Request.Context(), org.OrganizationID, id)
	if err != nil {
		respondSESConnectionError(c, "Failed to bind the domain to Amazon SES", err)
		return
	}
	response.Success(c, toMailDomainResponse(mailDomain))
}

// UnbindMailDomainSESConnection returns a domain to the instance providers.
func (h *Handler) UnbindMailDomainSESConnection(c *gin.Context) {
	org, ok := managerScope(c)
	if !ok {
		return
	}
	id, ok := handler.ParseID(c, "domain_id")
	if !ok {
		return
	}
	privateResponse(c)
	if err := h.domains.UnbindDomainSESConnection(c.Request.Context(), org.OrganizationID, id); err != nil {
		respondSESConnectionError(c, "Failed to unbind the domain from Amazon SES", err)
		return
	}
	response.NoContent(c)
}
