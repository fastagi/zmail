package mailbox

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
)

type recordingTransport struct {
	sent   []mailtransport.Message
	result mailtransport.Result
	err    error
}

func (t *recordingTransport) Send(_ context.Context, mail mailtransport.Message) (mailtransport.Result, error) {
	t.sent = append(t.sent, mail)
	return t.result, t.err
}

func sesMailboxConfig() config.MailboxConfig {
	return config.MailboxConfig{
		Provider:            config.MailboxProviderSES,
		Domain:              "mail.example.com",
		SESRegion:           "us-east-1",
		SESAccessKeyID:      "AKIAEXAMPLEKEY",
		SESSecretAccessKey:  "super-secret-value",
		SESSessionToken:     "session-token-value",
		SESConfigurationSet: "zmail-events",
		SESSNSTopicARN:      "arn:aws:sns:us-east-1:123456789012:zmail",
	}
}

func newProvidersFixture(t *testing.T, cfg config.MailboxConfig, transport mailtransport.Transport) (*OperatorProvidersHandler, *gin.Engine, *[]string) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	built := []string{}
	h := &OperatorProvidersHandler{
		mailbox: cfg,
		newTransport: func(provider string, _ config.MailboxConfig) mailtransport.Transport {
			built = append(built, provider)
			return transport
		},
		limit: ratelimit.NewMemoryStores().New(ratelimit.Rule{
			Name: ruleOperatorProviderTestSend, Max: operatorProviderTestSendsPerMinute, Window: time.Minute,
		}),
		now: func() time.Time { return time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC) },
	}
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set("userID", uint(7)) })
	engine.GET("/mail-providers", h.Status)
	engine.POST("/mail-providers/test-sends", h.TestSend)
	return h, engine, &built
}

func serveJSON(t *testing.T, engine *gin.Engine, method, path, body string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	var decoded map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &decoded), rec.Body.String())
	return rec, decoded
}

func TestOperatorProvidersStatusReportsSESWithoutSecrets(t *testing.T) {
	_, engine, _ := newProvidersFixture(t, sesMailboxConfig(), &recordingTransport{})
	rec, body := serveJSON(t, engine, http.MethodGet, "/mail-providers", "")

	require.Equal(t, http.StatusOK, rec.Code)
	for _, secret := range []string{"AKIAEXAMPLEKEY", "super-secret-value", "session-token-value", "arn:aws:sns"} {
		assert.NotContains(t, rec.Body.String(), secret)
	}
	data := body["data"].(map[string]any)
	assert.Equal(t, "ses", data["default_provider"])
	assert.Equal(t, "mail.example.com", data["sending_domain"])
	providers := data["providers"].([]any)
	require.Len(t, providers, 2)
	cloudflare := providers[0].(map[string]any)
	assert.Equal(t, "cloudflare", cloudflare["provider"])
	assert.Equal(t, false, cloudflare["configured"])
	assert.Equal(t, false, cloudflare["default"])
	assert.NotContains(t, cloudflare, "region")
	ses := providers[1].(map[string]any)
	assert.Equal(t, "ses", ses["provider"])
	assert.Equal(t, true, ses["configured"])
	assert.Equal(t, true, ses["default"])
	assert.Equal(t, "us-east-1", ses["region"])
	assert.Equal(t, "email.us-east-1.amazonaws.com", ses["endpoint_host"])
	assert.Equal(t, "zmail-events", ses["configuration_set"])
	assert.Equal(t, true, ses["sns_events_configured"])
}

func TestOperatorProvidersStatusEndpointHostDropsPathAndCredentials(t *testing.T) {
	cfg := sesMailboxConfig()
	cfg.SESEndpoint = "https://user:pass@ses.internal.example:8443/prefix"
	_, engine, _ := newProvidersFixture(t, cfg, &recordingTransport{})
	rec, _ := serveJSON(t, engine, http.MethodGet, "/mail-providers", "")
	assert.Contains(t, rec.Body.String(), `"endpoint_host":"ses.internal.example:8443"`)
	assert.NotContains(t, rec.Body.String(), "pass")
	assert.NotContains(t, rec.Body.String(), "prefix")
}

func TestOperatorProviderTestSendAccepted(t *testing.T) {
	transport := &recordingTransport{result: mailtransport.Result{Provider: "ses", MessageID: "0100018c-abc"}}
	_, engine, built := newProvidersFixture(t, sesMailboxConfig(), transport)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/test-sends",
		`{"provider":"ses","to":"ops@example.org"}`)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, []string{"ses"}, *built)
	require.Len(t, transport.sent, 1)
	sent := transport.sent[0]
	assert.Equal(t, "noreply@mail.example.com", sent.FromAddress)
	assert.Equal(t, []string{"ops@example.org"}, sent.To)
	assert.Contains(t, sent.Subject, "Amazon SES")
	assert.NotEmpty(t, sent.TextBody)
	data := body["data"].(map[string]any)
	assert.Equal(t, "accepted", data["outcome"])
	assert.Equal(t, "0100018c-abc", data["message_id"])
	assert.Equal(t, "noreply@mail.example.com", data["from"])
	assert.Equal(t, "2026-12-09T10:00:00Z", data["sent_at"])
}

func TestOperatorProviderTestSendUsesGivenFrom(t *testing.T) {
	transport := &recordingTransport{}
	_, engine, _ := newProvidersFixture(t, sesMailboxConfig(), transport)
	rec, _ := serveJSON(t, engine, http.MethodPost, "/mail-providers/test-sends",
		`{"provider":"ses","to":"ops@example.org","from":"hello@verified.example"}`)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Len(t, transport.sent, 1)
	assert.Equal(t, "hello@verified.example", transport.sent[0].FromAddress)
}

func TestOperatorProviderTestSendReportsProviderRejection(t *testing.T) {
	transport := &recordingTransport{err: &mailtransport.Error{
		Code: "ses.message_rejected", Responded: true, StatusCode: http.StatusBadRequest, Permanent: true,
	}}
	_, engine, _ := newProvidersFixture(t, sesMailboxConfig(), transport)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/test-sends",
		`{"provider":"ses","to":"ops@example.org"}`)

	require.Equal(t, http.StatusOK, rec.Code)
	data := body["data"].(map[string]any)
	assert.Equal(t, "rejected", data["outcome"])
	assert.Equal(t, "ses.message_rejected", data["provider_code"])
	assert.EqualValues(t, http.StatusBadRequest, data["provider_status"])
	assert.Equal(t, "", data["message_id"])
}

func TestOperatorProviderTestSendReportsUnknownOutcome(t *testing.T) {
	transport := &recordingTransport{err: errors.New("dial tcp: i/o timeout")}
	_, engine, _ := newProvidersFixture(t, sesMailboxConfig(), transport)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/test-sends",
		`{"provider":"ses","to":"ops@example.org"}`)

	require.Equal(t, http.StatusOK, rec.Code)
	data := body["data"].(map[string]any)
	assert.Equal(t, "unavailable", data["outcome"])
	assert.NotContains(t, rec.Body.String(), "dial tcp")
}

func TestOperatorProviderTestSendRefusesUnconfiguredProviderWithoutSending(t *testing.T) {
	transport := &recordingTransport{}
	_, engine, built := newProvidersFixture(t, sesMailboxConfig(), transport)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/test-sends",
		`{"provider":"cloudflare","to":"ops@example.org"}`)

	require.Equal(t, http.StatusConflict, rec.Code)
	assert.Equal(t, "MAILBOX.PROVIDER_NOT_CONFIGURED", body["error_code"])
	assert.Empty(t, *built)
	assert.Empty(t, transport.sent)
}

func TestOperatorProviderTestSendValidatesInput(t *testing.T) {
	transport := &recordingTransport{}
	_, engine, _ := newProvidersFixture(t, sesMailboxConfig(), transport)
	for name, body := range map[string]string{
		"unknown provider":   `{"provider":"log","to":"ops@example.org"}`,
		"missing recipient":  `{"provider":"ses"}`,
		"invalid recipient":  `{"provider":"ses","to":"not-an-address"}`,
		"display name":       `{"provider":"ses","to":"Ops <ops@example.org>"}`,
		"several recipients": `{"provider":"ses","to":"a@example.org, b@example.org"}`,
		"invalid from":       `{"provider":"ses","to":"ops@example.org","from":"nope"}`,
	} {
		t.Run(name, func(t *testing.T) {
			rec, decoded := serveJSON(t, engine, http.MethodPost, "/mail-providers/test-sends", body)
			assert.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())
			assert.Equal(t, "COMMON.VALIDATION_FAILED", decoded["error_code"])
		})
	}
	assert.Empty(t, transport.sent)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/mail-providers/test-sends", bytes.NewBufferString(`[1]`))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(rec, req)
	assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

func TestOperatorProviderTestSendIsRateLimitedPerOperator(t *testing.T) {
	transport := &recordingTransport{}
	_, engine, _ := newProvidersFixture(t, sesMailboxConfig(), transport)
	for range operatorProviderTestSendsPerMinute {
		rec, _ := serveJSON(t, engine, http.MethodPost, "/mail-providers/test-sends",
			`{"provider":"ses","to":"ops@example.org"}`)
		require.Equal(t, http.StatusOK, rec.Code)
	}
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/test-sends",
		`{"provider":"ses","to":"ops@example.org"}`)
	assert.Equal(t, http.StatusTooManyRequests, rec.Code)
	assert.Equal(t, "COMMON.RATE_LIMITED", body["error_code"])
	assert.NotEmpty(t, rec.Header().Get("Retry-After"))
	assert.Len(t, transport.sent, operatorProviderTestSendsPerMinute)
}

func TestNewOperatorTestTransportBuildsKnownProvidersOnly(t *testing.T) {
	cfg := sesMailboxConfig()
	assert.IsType(t, &mailtransport.SES{}, newOperatorTestTransport(config.MailboxProviderSES, cfg))
	assert.IsType(t, &mailtransport.Cloudflare{}, newOperatorTestTransport(config.MailboxProviderCloudflare, cfg))
	assert.Nil(t, newOperatorTestTransport(config.MailboxProviderLog, cfg))
}
