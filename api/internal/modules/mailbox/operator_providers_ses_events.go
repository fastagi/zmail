package mailbox

import (
	"context"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/pkg/response"
)

const (
	// sesDeliveryEventsPath is the route Amazon SNS posts SES delivery events to.
	sesDeliveryEventsPath = "/v1/mail-delivery-events/ses"
	// operatorSESEventsLimit bounds the recent SES delivery events an operator sees.
	operatorSESEventsLimit = 20
	// sesProviderEventPrefix marks the provider event IDs the SNS ingestion stores.
	sesProviderEventPrefix = "ses:"
)

// sesCallbackURL joins the API's public origin (APP_URL) and the SNS callback path. It returns ""
// when APP_URL is not an absolute http(s) URL without credentials, query, or fragment, so the
// operator is told to prepend the public API origin instead of being shown a wrong URL.
func sesCallbackURL(appURL string) string {
	base, err := url.Parse(strings.TrimSpace(appURL))
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") || base.Host == "" ||
		base.User != nil || base.RawQuery != "" || base.Fragment != "" || base.Opaque != "" {
		return ""
	}
	base.Path = strings.TrimRight(base.Path, "/") + sesDeliveryEventsPath
	base.RawPath = ""
	return base.String()
}

// sesDeliveryEventRecord is one stored SES delivery event, without its recipient.
type sesDeliveryEventRecord struct {
	MessageKind       string
	Type              string
	Detail            string
	ProviderMessageID string
	OccurredAt        time.Time
	ReceivedAt        time.Time
}

type sesDeliveryEventStore interface {
	recentSESDeliveryEvents(ctx context.Context, limit int) ([]sesDeliveryEventRecord, error)
}

// recentSESDeliveryEvents reads the newest SES delivery events stored for mailbox and
// transactional messages. Each table is walked newest first by primary key and cut at limit, so
// the read stays bounded however many events the instance stored. Recipients are never selected.
func (r *repository) recentSESDeliveryEvents(ctx context.Context, limit int) ([]sesDeliveryEventRecord, error) {
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	var rows []sesDeliveryEventRecord
	err := r.conn(ctx).Raw(`
		SELECT message_kind, type, detail, provider_message_id, occurred_at, received_at FROM (
			(SELECT 'mailbox' AS message_kind, e.type, e.detail, m.message_id AS provider_message_id,
				e.occurred_at, COALESCE(e.created_at, e.occurred_at) AS received_at, e.id
			FROM mail_message_events e
			JOIN mail_messages m ON m.id = e.message_id
			WHERE e.provider_event_id LIKE ?
			ORDER BY e.id DESC
			LIMIT ?)
			UNION ALL
			(SELECT 'transactional' AS message_kind, e.type, e.detail,
				COALESCE(t.provider_message_id, '') AS provider_message_id,
				e.occurred_at, e.created_at AS received_at, e.id
			FROM transactional_message_events e
			JOIN transactional_messages t ON t.id = e.message_id
			WHERE e.provider_event_id LIKE ?
			ORDER BY e.id DESC
			LIMIT ?)
		) recent
		ORDER BY received_at DESC, occurred_at DESC, id DESC
		LIMIT ?`,
		sesProviderEventPrefix+"%", limit, sesProviderEventPrefix+"%", limit, limit,
	).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	return rows, nil
}

// OperatorSESEventsHandler serves the recent Amazon SES delivery events (received over SNS) to the
// starter that owns operator authorization. It applies no membership check and must only be
// mounted behind it.
type OperatorSESEventsHandler struct {
	store sesDeliveryEventStore
}

// NewOperatorSESEventsHandler creates the operator SES delivery event handler.
func NewOperatorSESEventsHandler(repo *repository) *OperatorSESEventsHandler {
	return &OperatorSESEventsHandler{store: repo}
}

type operatorSESDeliveryEventResponse struct {
	MessageKind       string    `json:"message_kind"`
	Type              string    `json:"type"`
	Detail            string    `json:"detail"`
	ProviderMessageID string    `json:"provider_message_id"`
	OccurredAt        time.Time `json:"occurred_at"`
	ReceivedAt        time.Time `json:"received_at"`
}

type operatorSESDeliveryEventsResponse struct {
	Limit          int        `json:"limit"`
	LastReceivedAt *time.Time `json:"last_received_at"`
	// fastbuild:bounded-list max=20 reason=most_recent_ses_events_window
	Events []operatorSESDeliveryEventResponse `json:"events"`
}

// Recent serves GET /v1/operator/mail-providers/ses-events: the newest stored SES delivery events,
// newest first, with no recipient address or message content.
func (h *OperatorSESEventsHandler) Recent(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	records, err := h.store.recentSESDeliveryEvents(c.Request.Context(), operatorSESEventsLimit)
	if err != nil {
		response.HandleError(c, "Failed to list SES delivery events", err)
		return
	}
	out := operatorSESDeliveryEventsResponse{
		Limit:  operatorSESEventsLimit,
		Events: make([]operatorSESDeliveryEventResponse, 0, len(records)),
	}
	for _, record := range records {
		if len(out.Events) == operatorSESEventsLimit {
			break
		}
		receivedAt := record.ReceivedAt.UTC()
		if out.LastReceivedAt == nil || receivedAt.After(*out.LastReceivedAt) {
			out.LastReceivedAt = &receivedAt
		}
		out.Events = append(out.Events, operatorSESDeliveryEventResponse{
			MessageKind:       record.MessageKind,
			Type:              record.Type,
			Detail:            record.Detail,
			ProviderMessageID: record.ProviderMessageID,
			OccurredAt:        record.OccurredAt.UTC(),
			ReceivedAt:        receivedAt,
		})
	}
	response.Success(c, out)
}
