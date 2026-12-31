package mailbox

import (
	"context"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
)

type stubSESAccountReader struct {
	calls  int
	status mailtransport.SESAccountStatus
	err    error
}

func (r *stubSESAccountReader) GetAccount(ctx context.Context) (mailtransport.SESAccountStatus, error) {
	r.calls++
	if _, ok := ctx.Deadline(); !ok {
		panic("GetAccount called without a deadline")
	}
	return r.status, r.err
}

func serveSESAccount(t *testing.T, cfg config.MailboxConfig, reader *stubSESAccountReader) (*http.Response, map[string]any, string) {
	t.Helper()
	h, engine, _ := newProvidersFixture(t, cfg, &recordingTransport{})
	h.newSESAccount = func(config.MailboxConfig) mailtransport.SESAccountReader { return reader }
	engine.GET("/mail-providers/ses-account", h.SESAccount)
	rec, body := serveJSON(t, engine, http.MethodGet, "/mail-providers/ses-account", "")
	return rec.Result(), body, rec.Body.String()
}

func TestOperatorSESAccountReportsSandboxAndQuota(t *testing.T) {
	reader := &stubSESAccountReader{status: mailtransport.SESAccountStatus{
		ProductionAccessEnabled: false,
		SendingEnabled:          true,
		EnforcementStatus:       "HEALTHY",
		SendQuota:               mailtransport.SESSendQuota{Max24HourSend: 200, MaxSendRate: 1, SentLast24Hours: 12},
	}}
	resp, body, raw := serveSESAccount(t, sesMailboxConfig(), reader)

	require.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, "private, no-store", resp.Header.Get("Cache-Control"))
	assert.Equal(t, 1, reader.calls)
	for _, secret := range []string{"AKIAEXAMPLEKEY", "super-secret-value", "session-token-value"} {
		assert.NotContains(t, raw, secret)
	}
	data := body["data"].(map[string]any)
	assert.Equal(t, "us-east-1", data["region"])
	assert.Equal(t, "ok", data["outcome"])
	assert.Equal(t, "", data["provider_code"])
	assert.Equal(t, "2026-12-09T10:00:00Z", data["checked_at"])
	account := data["account"].(map[string]any)
	assert.Equal(t, false, account["production_access_enabled"])
	assert.Equal(t, true, account["sending_enabled"])
	assert.Equal(t, "HEALTHY", account["enforcement_status"])
	quota := account["send_quota"].(map[string]any)
	assert.EqualValues(t, 200, quota["max_24_hour_send"])
	assert.EqualValues(t, 1, quota["max_send_rate"])
	assert.EqualValues(t, 12, quota["sent_last_24_hours"])
}

func TestOperatorSESAccountNotConfiguredMakesNoCall(t *testing.T) {
	cfg := sesMailboxConfig()
	cfg.SESSecretAccessKey = ""
	reader := &stubSESAccountReader{}
	resp, body, _ := serveSESAccount(t, cfg, reader)

	require.Equal(t, http.StatusConflict, resp.StatusCode)
	assert.Equal(t, 0, reader.calls)
	assert.Equal(t, "MAILBOX.PROVIDER_NOT_CONFIGURED", body["error_code"])
}

func TestOperatorSESAccountReaderNotConfiguredIsConflict(t *testing.T) {
	reader := &stubSESAccountReader{err: mailtransport.ErrNotConfigured}
	resp, body, _ := serveSESAccount(t, sesMailboxConfig(), reader)

	require.Equal(t, http.StatusConflict, resp.StatusCode)
	assert.Equal(t, "MAILBOX.PROVIDER_NOT_CONFIGURED", body["error_code"])
}

func TestOperatorSESAccountProviderRefusalIsRejectedOutcome(t *testing.T) {
	reader := &stubSESAccountReader{err: &mailtransport.Error{
		Code: "ses.access_denied_exception", Responded: true, StatusCode: http.StatusForbidden, Permanent: true,
	}}
	resp, body, _ := serveSESAccount(t, sesMailboxConfig(), reader)

	require.Equal(t, http.StatusOK, resp.StatusCode)
	data := body["data"].(map[string]any)
	assert.Equal(t, "rejected", data["outcome"])
	assert.Equal(t, "ses.access_denied_exception", data["provider_code"])
	assert.EqualValues(t, http.StatusForbidden, data["provider_status"])
	assert.Nil(t, data["account"])
}

func TestOperatorSESAccountUnreachableIsUnavailableOutcome(t *testing.T) {
	reader := &stubSESAccountReader{err: &mailtransport.Error{Code: "transport.unreachable"}}
	resp, body, _ := serveSESAccount(t, sesMailboxConfig(), reader)

	require.Equal(t, http.StatusOK, resp.StatusCode)
	data := body["data"].(map[string]any)
	assert.Equal(t, "unavailable", data["outcome"])
	assert.Equal(t, "transport.unreachable", data["provider_code"])
	assert.EqualValues(t, 0, data["provider_status"])
	assert.Nil(t, data["account"])
}
