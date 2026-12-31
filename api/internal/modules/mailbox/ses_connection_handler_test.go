package mailbox

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	"github.com/fastagi/zmail/api/pkg/response"
)

func newSESConnectionHandlerFixture(t *testing.T, role domain.OrganizationRole) (*sesConnectionFixture, func(method, path, body string) (int, map[string]any, http.Header)) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	f := newSESConnectionFixture(t)
	handler := NewHandler(f.service)
	response.DefaultErrorMapper.Register(domain.ErrPermissionDenied, http.StatusForbidden, domain.CodePermissionDenied)
	handler.RegisterErrorMappings(response.DefaultErrorMapper)
	organization := membership(role)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Request = c.Request.WithContext(domain.WithOrganizationContext(c.Request.Context(), *organization))
		c.Next()
	})
	router.GET("/mail-ses-connection", handler.GetSESConnection)
	router.PUT("/mail-ses-connection", handler.ConnectSESConnection)
	router.POST("/mail-ses-connection/checks", handler.CheckSESConnection)
	router.DELETE("/mail-ses-connection", handler.DisconnectSESConnection)
	router.PUT("/mail-ses-connection/domains/:domain_id", handler.BindMailDomainSESConnection)
	router.DELETE("/mail-ses-connection/domains/:domain_id", handler.UnbindMailDomainSESConnection)
	do := func(method, path, body string) (int, map[string]any, http.Header) {
		request := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		if body != "" {
			request.Header.Set("Content-Type", "application/json")
		}
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, request)
		decoded := map[string]any{}
		_ = json.Unmarshal(recorder.Body.Bytes(), &decoded)
		assert.NotContains(t, recorder.Body.String(), testSESSecret)
		assert.NotContains(t, recorder.Body.String(), testSESKeyID)
		return recorder.Code, decoded, recorder.Header()
	}
	return f, do
}

func TestSESConnectionHandlersMaskAndMapErrors(t *testing.T) {
	f, do := newSESConnectionHandlerFixture(t, domain.OrganizationRoleAdmin)
	connect := `{"access_key_id":"` + testSESKeyID + `","secret_access_key":"` + testSESSecret + `","region":"eu-west-1"}`

	status, body, headers := do(http.MethodGet, "/mail-ses-connection", "")
	require.Equal(t, http.StatusOK, status, body)
	assert.Equal(t, map[string]any{"connection": nil}, body["data"])
	assert.Equal(t, "private, no-store", headers.Get("Cache-Control"))

	status, body, _ = do(http.MethodPut, "/mail-ses-connection", `{"access_key_id":"nope","secret_access_key":"`+testSESSecret+`","region":"eu-west-1"}`)
	assert.Equal(t, http.StatusUnprocessableEntity, status)
	assert.Equal(t, domain.CodeValidationFailed, body["error_code"])

	f.probe.accountErr = &mailtransport.Error{Code: "ses.unrecognized_client_exception", Responded: true, StatusCode: http.StatusForbidden}
	status, body, _ = do(http.MethodPut, "/mail-ses-connection", connect)
	assert.Equal(t, http.StatusUnprocessableEntity, status)
	assert.Equal(t, domain.CodeMailSESCredentialsRejected, body["error_code"])

	f.probe.accountErr = &mailtransport.Error{Code: "transport.unreachable"}
	status, body, _ = do(http.MethodPut, "/mail-ses-connection", connect)
	assert.Equal(t, http.StatusBadGateway, status)
	assert.Equal(t, domain.CodeMailSESProviderFailed, body["error_code"])

	f.probe.accountErr = nil
	status, body, _ = do(http.MethodPut, "/mail-ses-connection", connect)
	require.Equal(t, http.StatusOK, status, body)
	connection := body["data"].(map[string]any)["connection"].(map[string]any)
	assert.Equal(t, "AKIA************WXYZ", connection["access_key_id_masked"])
	assert.Equal(t, "eu-west-1", connection["region"])
	assert.Equal(t, true, connection["sending_enabled"])
	_, hasSecret := connection["secret_access_key"]
	assert.False(t, hasSecret)

	f.addDomain(1, testSESDomainOrg, "mail.acme.test")
	status, body, _ = do(http.MethodPut, "/mail-ses-connection/domains/1", "")
	assert.Equal(t, http.StatusUnprocessableEntity, status)
	assert.Equal(t, domain.CodeMailSESIdentityNotVerified, body["error_code"])

	f.probe.identities["mail.acme.test"] = true
	status, body, _ = do(http.MethodPut, "/mail-ses-connection/domains/1", "")
	require.Equal(t, http.StatusOK, status, body)
	assert.Equal(t, true, body["data"].(map[string]any)["ses_connection_bound"])

	status, body, _ = do(http.MethodDelete, "/mail-ses-connection", "")
	assert.Equal(t, http.StatusConflict, status)
	assert.Equal(t, domain.CodeMailSESConnectionInUse, body["error_code"])

	status, _, _ = do(http.MethodDelete, "/mail-ses-connection/domains/1", "")
	assert.Equal(t, http.StatusNoContent, status)
	status, _, _ = do(http.MethodDelete, "/mail-ses-connection", "")
	assert.Equal(t, http.StatusNoContent, status)
	status, body, _ = do(http.MethodPost, "/mail-ses-connection/checks", "")
	assert.Equal(t, http.StatusNotFound, status)
	assert.Equal(t, domain.CodeMailSESConnectionNotFound, body["error_code"])
}

func TestSESConnectionHandlersRateLimitWithRetryAfter(t *testing.T) {
	f, do := newSESConnectionHandlerFixture(t, domain.OrganizationRoleOwner)
	f.service.sesConnectionLimits = newSESConnectionLimit(nil)
	f.connect(t)
	var status int
	var body map[string]any
	var headers http.Header
	for range sesConnectionChecksPerMinute {
		status, body, headers = do(http.MethodPost, "/mail-ses-connection/checks", "")
	}
	assert.Equal(t, http.StatusTooManyRequests, status)
	assert.Equal(t, domain.CodeRateLimited, body["error_code"])
	assert.NotEmpty(t, headers.Get("Retry-After"))
}

func TestSESConnectionHandlersRefuseMembers(t *testing.T) {
	_, do := newSESConnectionHandlerFixture(t, domain.OrganizationRoleMember)
	for _, route := range [][2]string{
		{http.MethodGet, "/mail-ses-connection"}, {http.MethodPut, "/mail-ses-connection"},
		{http.MethodDelete, "/mail-ses-connection"}, {http.MethodPut, "/mail-ses-connection/domains/1"},
	} {
		status, body, _ := do(route[0], route[1], "")
		assert.Equal(t, http.StatusForbidden, status, strings.Join(route[:], " "))
		assert.Equal(t, domain.CodePermissionDenied, body["error_code"])
	}
}
