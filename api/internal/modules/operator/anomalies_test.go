package operator

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/middleware"
	"github.com/fastagi/zmail/api/internal/modules/mailbox"
)

func TestHTTPAnomaliesAndPublicMailboxFreezeEndpoints(t *testing.T) {
	f := newCapabilityFixture(t)
	f.grants.operators = map[uint]bool{1: true, 3: true}
	f.grants.scopes = map[uint]domain.OperatorScope{
		1: domain.OperatorScopeFull,
		3: domain.OperatorScopeMailMetrics,
	}

	middleware.DefaultAnomalyRecorder.Record(middleware.HTTPAnomaly{
		ID:         "test-anom-502",
		Method:     http.MethodPost,
		Path:       "/v1/mail-ai-chat",
		StatusCode: http.StatusBadGateway,
		ErrorCode:  "MAILBOX.AI_UPSTREAM_FAILED",
		LatencyMs:  350,
		RequestID:  "req-test-502",
		CreatedAt:  time.Now().UTC(),
	})

	// Metrics-only operator can read HTTP anomalies.
	f.auth.identity = &domain.AuthenticationIdentity{UserID: 3, Audience: domain.SessionAudienceOperator}
	readResp := f.do(t, call{
		method: http.MethodGet,
		path:   "/v1/operator/http-anomalies?status_group=5xx&q=req-test-502",
		cookie: testCredential,
	})
	require.Equal(t, http.StatusOK, readResp.Code)
	var envelope struct {
		Data struct {
			Items   []middleware.HTTPAnomaly      `json:"items"`
			Summary middleware.HTTPAnomalySummary `json:"summary"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(readResp.Body.Bytes(), &envelope))
	require.NotEmpty(t, envelope.Data.Items)
	assert.Equal(t, "req-test-502", envelope.Data.Items[0].RequestID)

	// Metrics-only operator CANNOT freeze a public mailbox (requires operator:manage).
	forbidFreeze := f.do(t, call{
		method: http.MethodPost,
		path:   "/v1/operator/public-mailboxes/999/freeze",
		body:   `{"reason":"bounce_spike"}`,
		origin: testOrigin,
		cookie: testCredential,
		csrf:   csrfToken(testCredential),
	})
	assert.Equal(t, http.StatusForbidden, forbidFreeze.Code)
	assert.Equal(t, domain.CodeOperatorCapability, errorCode(t, forbidFreeze))

	// Full operator must pass CSRF on freeze/unfreeze.
	f.auth.identity = &domain.AuthenticationIdentity{UserID: 1, Audience: domain.SessionAudienceOperator}
	missingCSRF := f.do(t, call{
		method: http.MethodPost,
		path:   "/v1/operator/public-mailboxes/999/freeze",
		body:   `{"reason":"bounce_spike"}`,
		origin: testOrigin,
		cookie: testCredential,
	})
	assert.Equal(t, http.StatusForbidden, missingCSRF.Code)
	assert.Equal(t, domain.CodeOperatorCSRFRejected, errorCode(t, missingCSRF))

	// Valid freeze & unfreeze succeed and toggle outbound circuit breaker state.
	freezeOK := f.do(t, call{
		method: http.MethodPost,
		path:   "/v1/operator/public-mailboxes/999/freeze",
		body:   `{"reason":"bounce_spike"}`,
		origin: testOrigin,
		cookie: testCredential,
		csrf:   csrfToken(testCredential),
	})
	require.Equal(t, http.StatusOK, freezeOK.Code)

	unfreezeOK := f.do(t, call{
		method: http.MethodPost,
		path:   "/v1/operator/public-mailboxes/999/unfreeze",
		origin: testOrigin,
		cookie: testCredential,
		csrf:   csrfToken(testCredential),
	})
	require.Equal(t, http.StatusOK, unfreezeOK.Code)
	mailbox.SetPublicMailboxFreeze(999, false, "", time.Now().UTC())
}
