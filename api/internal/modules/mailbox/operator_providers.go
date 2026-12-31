package mailbox

import (
	"context"
	"errors"
	"math"
	"net/http"
	"net/mail"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
	auditstarter "github.com/fastagi/zmail/api/internal/modules/audit"
	"github.com/fastagi/zmail/api/pkg/handler"
	"github.com/fastagi/zmail/api/pkg/response"
)

const (
	// operatorProviderTestSendsPerMinute bounds the test sends of one operator.
	operatorProviderTestSendsPerMinute = 5
	ruleOperatorProviderTestSend       = "operator_mail_provider_test_send"
	operatorProviderTestSendTimeout    = 30 * time.Second

	providerTestOutcomeAccepted    = "accepted"
	providerTestOutcomeRejected    = "rejected"
	providerTestOutcomeUnavailable = "unavailable"
)

// operatorTestableProviders are the outbound providers an operator can test, in display order.
var operatorTestableProviders = []string{config.MailboxProviderCloudflare, config.MailboxProviderSES}

// OperatorProvidersHandler serves the operator view of the instance's outbound mail providers:
// which are configured, their non-secret settings, and a one-message test send through one of
// them. Credentials stay environment configuration and are never returned.
type OperatorProvidersHandler struct {
	mailbox config.MailboxConfig
	// appURL is the API's public origin (APP_URL); the SNS callback URL is derived from it.
	appURL       string
	newTransport func(provider string, cfg config.MailboxConfig) mailtransport.Transport
	// newSESAccount builds the SES account reader; nil uses mailtransport.NewSESAccount.
	newSESAccount func(cfg config.MailboxConfig) mailtransport.SESAccountReader
	limit         ratelimit.Store
	now           func() time.Time
	// newSESIdentityReader and identityLimit serve the SES sender identity check.
	newSESIdentityReader func(cfg config.MailboxConfig) mailtransport.SESIdentityReader
	identityLimit        ratelimit.Store
}

// NewOperatorProvidersHandler creates the operator mail provider handler from typed configuration.
func NewOperatorProvidersHandler(cfg *config.Config, limits *ratelimit.Stores) *OperatorProvidersHandler {
	var mailboxConfig config.MailboxConfig
	var appURL string
	if cfg != nil {
		mailboxConfig = cfg.Mailbox.Resolved(cfg.IsProduction())
		appURL = cfg.App.URL
	}
	if limits == nil {
		limits = ratelimit.NewMemoryStores()
	}
	return &OperatorProvidersHandler{
		mailbox:      mailboxConfig,
		appURL:       appURL,
		newTransport: newOperatorTestTransport,
		limit: limits.New(ratelimit.Rule{
			Name: ruleOperatorProviderTestSend, Max: operatorProviderTestSendsPerMinute, Window: time.Minute,
		}),
		now:                  time.Now,
		newSESIdentityReader: mailtransport.NewSESIdentityReader,
		identityLimit:        newOperatorSESIdentityCheckLimit(limits),
	}
}

func newOperatorTestTransport(provider string, cfg config.MailboxConfig) mailtransport.Transport {
	switch provider {
	case config.MailboxProviderCloudflare:
		return mailtransport.NewCloudflare(cfg)
	case config.MailboxProviderSES:
		return mailtransport.NewSES(cfg)
	default:
		return nil
	}
}

type operatorMailProviderResponse struct {
	Provider   string `json:"provider"`
	Configured bool   `json:"configured"`
	Default    bool   `json:"default"`
	// SES-only settings; empty for other providers.
	Region              string `json:"region,omitempty"`
	EndpointHost        string `json:"endpoint_host,omitempty"`
	ConfigurationSet    string `json:"configuration_set,omitempty"`
	SNSEventsConfigured *bool  `json:"sns_events_configured,omitempty"`
	// SNSCallbackPath is the API path SNS posts SES events to; SNSCallbackURL prefixes APP_URL
	// and is empty when APP_URL is not an absolute http(s) origin.
	SNSCallbackPath string `json:"sns_callback_path,omitempty"`
	SNSCallbackURL  string `json:"sns_callback_url,omitempty"`
}

type operatorMailProvidersResponse struct {
	DefaultProvider string `json:"default_provider"`
	SendingDomain   string `json:"sending_domain"`
	// fastbuild:bounded-list max=2 reason=fixed_outbound_provider_set
	Providers []operatorMailProviderResponse `json:"providers"`
}

func (h *OperatorProvidersHandler) configured(provider string) bool {
	switch provider {
	case config.MailboxProviderCloudflare:
		return strings.TrimSpace(h.mailbox.CloudflareAccountID) != "" &&
			strings.TrimSpace(h.mailbox.CloudflareAPIToken) != ""
	case config.MailboxProviderSES:
		return h.mailbox.SESConfigured()
	default:
		return false
	}
}

// Status serves GET /v1/operator/mail-providers.
func (h *OperatorProvidersHandler) Status(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	providers := make([]operatorMailProviderResponse, 0, len(operatorTestableProviders))
	for _, provider := range operatorTestableProviders {
		item := operatorMailProviderResponse{
			Provider:   provider,
			Configured: h.configured(provider),
			Default:    h.mailbox.Provider == provider,
		}
		if provider == config.MailboxProviderSES {
			item.Region = h.mailbox.SESRegion
			item.EndpointHost = sesEndpointHost(h.mailbox)
			item.ConfigurationSet = h.mailbox.SESConfigurationSet
			sns := strings.TrimSpace(h.mailbox.SESSNSTopicARN) != ""
			item.SNSEventsConfigured = &sns
			item.SNSCallbackPath = sesDeliveryEventsPath
			item.SNSCallbackURL = sesCallbackURL(h.appURL)
		}
		providers = append(providers, item)
	}
	response.Success(c, operatorMailProvidersResponse{
		DefaultProvider: h.mailbox.Provider,
		SendingDomain:   h.mailbox.Domain,
		Providers:       providers,
	})
}

// sesEndpointHost names the SES API host without scheme, path, or credentials.
func sesEndpointHost(cfg config.MailboxConfig) string {
	if endpoint := strings.TrimSpace(cfg.SESEndpoint); endpoint != "" {
		if parsed, err := url.Parse(endpoint); err == nil && parsed.Host != "" {
			return parsed.Host
		}
		return ""
	}
	if region := strings.TrimSpace(cfg.SESRegion); region != "" {
		return "email." + region + ".amazonaws.com"
	}
	return ""
}

type operatorProviderTestSendRequest struct {
	Provider string `json:"provider" binding:"required,oneof=cloudflare ses"`
	To       string `json:"to" binding:"required,email,max=254"`
	From     string `json:"from" binding:"omitempty,email,max=254"`
}

type operatorProviderTestSendResponse struct {
	Provider       string    `json:"provider"`
	From           string    `json:"from"`
	To             string    `json:"to"`
	Outcome        string    `json:"outcome"`
	MessageID      string    `json:"message_id"`
	ProviderCode   string    `json:"provider_code"`
	ProviderStatus int       `json:"provider_status"`
	SentAt         time.Time `json:"sent_at"`
}

// TestSend serves POST /v1/operator/mail-providers/test-sends: one plain-text message through the
// chosen provider. The provider's answer is the result, so a refusal is a 200 with outcome
// "rejected", not an API error. A provider without credentials is refused before any network call.
func (h *OperatorProvidersHandler) TestSend(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	var req operatorProviderTestSendRequest
	if !handler.BindJSON(c, &req) {
		return
	}
	to, ok := singleAddress(req.To)
	if !ok {
		response.ValidationFailed(c, map[string][]string{"to": {"to must be one email address"}})
		return
	}
	from := "noreply@" + h.mailbox.Domain
	if strings.TrimSpace(req.From) != "" {
		if from, ok = singleAddress(req.From); !ok {
			response.ValidationFailed(c, map[string][]string{"from": {"from must be one email address"}})
			return
		}
	}
	operatorID, ok := handler.GetUserID(c)
	if !ok {
		return
	}
	if !h.configured(req.Provider) {
		response.AbortWithCode(c, http.StatusConflict, domain.CodeMailProviderNotConfigured,
			"The "+req.Provider+" provider is not configured on this instance")
		return
	}
	transport := h.newTransport(req.Provider, h.mailbox)
	if transport == nil {
		response.AbortWithCode(c, http.StatusConflict, domain.CodeMailProviderNotConfigured,
			"The "+req.Provider+" provider is not configured on this instance")
		return
	}
	allowed, _, resetAt := h.limit.Take(c.Request.Context(), strconv.FormatUint(uint64(operatorID), 10))
	if !allowed {
		retryAfter := max(1, int(math.Ceil(time.Until(resetAt).Seconds())))
		c.Header("Retry-After", strconv.Itoa(retryAfter))
		response.AbortWithCode(c, http.StatusTooManyRequests, response.ErrorCodeRateLimited,
			"Too many provider test sends; try again shortly")
		return
	}

	now := h.now().UTC()
	ctx, cancel := context.WithTimeout(c.Request.Context(), operatorProviderTestSendTimeout)
	defer cancel()
	result, err := transport.Send(ctx, mailtransport.Message{
		FromAddress: from,
		FromName:    "Zmail",
		To:          []string{to},
		Subject:     "Zmail " + providerLabel(req.Provider) + " test",
		TextBody: "This is a test message sent by a Zmail operator to check the " +
			providerLabel(req.Provider) + " outbound provider.\n\nSent at " + now.Format(time.RFC3339) + ".\n",
	})

	resp := operatorProviderTestSendResponse{Provider: req.Provider, From: from, To: to, SentAt: now}
	var transportErr *mailtransport.Error
	switch {
	case err == nil:
		resp.Outcome = providerTestOutcomeAccepted
		resp.MessageID = result.MessageID
	case errors.As(err, &transportErr) && transportErr.Responded:
		resp.Outcome = providerTestOutcomeRejected
		resp.ProviderCode = transportErr.Code
		resp.ProviderStatus = transportErr.StatusCode
	case errors.Is(err, mailtransport.ErrNotConfigured):
		response.AbortWithCode(c, http.StatusConflict, domain.CodeMailProviderNotConfigured,
			"The "+req.Provider+" provider is not configured on this instance")
		return
	default:
		resp.Outcome = providerTestOutcomeUnavailable
		if transportErr != nil {
			resp.ProviderCode = transportErr.Code
		}
	}

	auditResult := domain.AuditResultSuccess
	if resp.Outcome != providerTestOutcomeAccepted {
		auditResult = domain.AuditResultFailure
	}
	auditstarter.RecordChange(c.Request.Context(), auditstarter.Change{
		Action:     "test_send",
		Resource:   "mail_providers",
		TargetType: "mail_provider",
		TargetID:   req.Provider,
		Result:     auditResult,
		Metadata: map[string]any{
			"provider":      req.Provider,
			"outcome":       resp.Outcome,
			"provider_code": resp.ProviderCode,
		},
	})
	response.Success(c, resp)
}

// singleAddress accepts exactly one bare address and returns it without a display name.
func singleAddress(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	parsed, err := mail.ParseAddress(raw)
	if err != nil || parsed.Address == "" || !strings.EqualFold(parsed.Address, raw) {
		return "", false
	}
	return parsed.Address, true
}

func providerLabel(provider string) string {
	switch provider {
	case config.MailboxProviderSES:
		return "Amazon SES"
	case config.MailboxProviderCloudflare:
		return "Cloudflare"
	default:
		return provider
	}
}
