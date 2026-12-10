package mailbox

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSESCallbackURLJoinsAppURL(t *testing.T) {
	cases := map[string]string{
		"https://api.example.com":         "https://api.example.com/v1/mail-delivery-events/ses",
		"https://api.example.com/":        "https://api.example.com/v1/mail-delivery-events/ses",
		" https://example.com/zmail-api/": "https://example.com/zmail-api/v1/mail-delivery-events/ses",
		"http://localhost:8025":           "http://localhost:8025/v1/mail-delivery-events/ses",
		"":                                "",
		"api.example.com":                 "",
		"ftp://api.example.com":           "",
		"https://user:pass@api.example":   "",
		"https://api.example.com/?a=b":    "",
		"https://api.example.com/#frag":   "",
	}
	for appURL, want := range cases {
		assert.Equal(t, want, sesCallbackURL(appURL), appURL)
	}
}

func TestOperatorProvidersStatusReportsSNSCallback(t *testing.T) {
	h, engine, _ := newProvidersFixture(t, sesMailboxConfig(), &recordingTransport{})
	h.appURL = "https://api.example.com"
	_, body := serveJSON(t, engine, http.MethodGet, "/mail-providers", "")
	providers := body["data"].(map[string]any)["providers"].([]any)
	ses := providers[1].(map[string]any)
	assert.Equal(t, "/v1/mail-delivery-events/ses", ses["sns_callback_path"])
	assert.Equal(t, "https://api.example.com/v1/mail-delivery-events/ses", ses["sns_callback_url"])
	cloudflare := providers[0].(map[string]any)
	assert.NotContains(t, cloudflare, "sns_callback_path")

	h.appURL = "not a url"
	_, body = serveJSON(t, engine, http.MethodGet, "/mail-providers", "")
	ses = body["data"].(map[string]any)["providers"].([]any)[1].(map[string]any)
	assert.Equal(t, "/v1/mail-delivery-events/ses", ses["sns_callback_path"])
	assert.NotContains(t, ses, "sns_callback_url")
}

type fakeSESEventStore struct {
	records []sesDeliveryEventRecord
	err     error
	limit   int
}

func (f *fakeSESEventStore) recentSESDeliveryEvents(_ context.Context, limit int) ([]sesDeliveryEventRecord, error) {
	f.limit = limit
	return f.records, f.err
}

func newSESEventsEngine(store sesDeliveryEventStore) *gin.Engine {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	engine.GET("/mail-providers/ses-events", (&OperatorSESEventsHandler{store: store}).Recent)
	return engine
}

func TestOperatorSESEventsListsRecentEvents(t *testing.T) {
	at := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	store := &fakeSESEventStore{records: []sesDeliveryEventRecord{
		{MessageKind: "mailbox", Type: "bounced", Detail: "5.1.1 general", ProviderMessageID: "0100-a",
			OccurredAt: at.Add(-time.Minute), ReceivedAt: at},
		{MessageKind: "transactional", Type: "delivered", ProviderMessageID: "0100-b",
			OccurredAt: at.Add(-time.Hour), ReceivedAt: at.Add(-time.Hour)},
	}}
	rec, body := serveJSON(t, newSESEventsEngine(store), http.MethodGet, "/mail-providers/ses-events", "")

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, "private, no-store", rec.Header().Get("Cache-Control"))
	assert.Equal(t, operatorSESEventsLimit, store.limit)
	data := body["data"].(map[string]any)
	assert.Equal(t, float64(20), data["limit"])
	assert.Equal(t, "2026-12-09T10:00:00Z", data["last_received_at"])
	events := data["events"].([]any)
	require.Len(t, events, 2)
	first := events[0].(map[string]any)
	assert.Equal(t, map[string]any{
		"message_kind": "mailbox", "type": "bounced", "detail": "5.1.1 general",
		"provider_message_id": "0100-a", "occurred_at": "2026-12-09T09:59:00Z",
		"received_at": "2026-12-09T10:00:00Z",
	}, first)
	assert.NotContains(t, rec.Body.String(), "recipient")
}

func TestOperatorSESEventsEmpty(t *testing.T) {
	rec, body := serveJSON(t, newSESEventsEngine(&fakeSESEventStore{}), http.MethodGet, "/mail-providers/ses-events", "")
	require.Equal(t, http.StatusOK, rec.Code)
	data := body["data"].(map[string]any)
	assert.Nil(t, data["last_received_at"])
	assert.Equal(t, []any{}, data["events"])
}

func TestOperatorSESEventsStoreFailure(t *testing.T) {
	rec, _ := serveJSON(t, newSESEventsEngine(&fakeSESEventStore{err: errors.New("boom")}),
		http.MethodGet, "/mail-providers/ses-events", "")
	assert.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.NotContains(t, rec.Body.String(), "boom")
}

func TestRecentSESDeliveryEventsReadsBothTablesWithoutRecipients(t *testing.T) {
	repo, db := openTransactionalRepository(t)
	ctx := context.Background()
	base := time.Date(2026, 12, 9, 8, 0, 0, 0, time.UTC)

	var mailboxID uint
	require.NoError(t, db.Raw(`INSERT INTO mailboxes (organization_id, created_by, address, display_name, type, created_at, updated_at)
		VALUES (10, 901, 'ops@acme.test', 'Ops', 'shared', now(), now()) RETURNING id`).Scan(&mailboxID).Error)
	var messageID uint
	require.NoError(t, db.Raw(`INSERT INTO mail_messages (mailbox_id, direction, status, from_address, message_id, created_at, updated_at)
		VALUES (?, 'outbound', 'sent', 'ops@acme.test', '0100-mailbox', now(), now()) RETURNING id`, mailboxID).Scan(&messageID).Error)

	insertEvent := func(eventType, providerEventID string, receivedAt time.Time) {
		t.Helper()
		require.NoError(t, db.Exec(`INSERT INTO mail_message_events (message_id, type, recipient, detail, provider_event_id, occurred_at, created_at)
			VALUES (?, ?, 'secret.person@example.com', '5.1.1 general', ?, ?, ?)`,
			messageID, eventType, providerEventID, receivedAt.Add(-time.Minute), receivedAt).Error)
	}
	insertEvent("delivered", "ses:aaa", base)
	insertEvent("bounced", "ses:bbb", base.Add(2*time.Hour))
	// A Cloudflare event is not an SES event.
	insertEvent("delivered", "cf-event-1", base.Add(3*time.Hour))

	tx := createTransactional(t, repo, newTransactional(base))
	require.NoError(t, db.Exec(`UPDATE transactional_messages SET provider_message_id = '0100-tx' WHERE id = ?`, tx.ID).Error)
	require.NoError(t, db.Exec(`INSERT INTO transactional_message_events (message_id, type, detail, provider_event_id, occurred_at, created_at)
		VALUES (?, 'complained', 'abuse', 'ses:ccc', ?, ?)`, tx.ID, base.Add(time.Hour), base.Add(time.Hour)).Error)

	records, err := repo.recentSESDeliveryEvents(ctx, 20)
	require.NoError(t, err)
	require.Len(t, records, 3)
	assert.Equal(t, "bounced", records[0].Type)
	assert.Equal(t, "mailbox", records[0].MessageKind)
	assert.Equal(t, "0100-mailbox", records[0].ProviderMessageID)
	assert.Equal(t, "5.1.1 general", records[0].Detail)
	assert.True(t, records[0].ReceivedAt.Equal(base.Add(2*time.Hour)))
	assert.True(t, records[0].OccurredAt.Equal(base.Add(2*time.Hour-time.Minute)))
	assert.Equal(t, "complained", records[1].Type)
	assert.Equal(t, "transactional", records[1].MessageKind)
	assert.Equal(t, "0100-tx", records[1].ProviderMessageID)
	assert.Equal(t, "delivered", records[2].Type)

	limited, err := repo.recentSESDeliveryEvents(ctx, 2)
	require.NoError(t, err)
	require.Len(t, limited, 2)
	assert.Equal(t, "bounced", limited[0].Type)
	assert.Equal(t, "complained", limited[1].Type)
}
