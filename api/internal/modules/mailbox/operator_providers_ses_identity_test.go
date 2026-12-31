package mailbox

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
)

// fakeSESIdentityReader answers from a fixed identity table and records each lookup.
type fakeSESIdentityReader struct {
	identities map[string]mailtransport.SESEmailIdentity
	errs       map[string]error
	lookups    []string
}

func (f *fakeSESIdentityReader) GetEmailIdentity(_ context.Context, identity string) (mailtransport.SESEmailIdentity, error) {
	f.lookups = append(f.lookups, identity)
	if err, ok := f.errs[identity]; ok {
		return mailtransport.SESEmailIdentity{}, err
	}
	found, ok := f.identities[identity]
	if !ok {
		return mailtransport.SESEmailIdentity{}, mailtransport.ErrSESIdentityNotFound
	}
	return found, nil
}

func verifiedDomainIdentity() mailtransport.SESEmailIdentity {
	return mailtransport.SESEmailIdentity{
		IdentityType:             "DOMAIN",
		VerifiedForSendingStatus: true,
		VerificationStatus:       "SUCCESS",
		DKIMSigningEnabled:       true,
		DKIMStatus:               "SUCCESS",
		DKIMSigningOrigin:        "AWS_SES",
		DKIMTokens:               []string{"abc123", "def456", "ghi789"},
		MailFromDomain:           "bounce.mail.example.com",
		MailFromDomainStatus:     "SUCCESS",
		MailFromBehaviorOnMX:     "USE_DEFAULT_VALUE",
	}
}

func newSESIdentityFixture(t *testing.T, cfg config.MailboxConfig, reader *fakeSESIdentityReader) (*gin.Engine, *int) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	built := 0
	h := &OperatorProvidersHandler{
		mailbox: cfg,
		newSESIdentityReader: func(config.MailboxConfig) mailtransport.SESIdentityReader {
			built++
			return reader
		},
		identityLimit: ratelimit.NewMemoryStores().New(ratelimit.Rule{
			Name: ruleOperatorSESIdentityCheck, Max: operatorSESIdentityChecksPerMinute, Window: time.Minute,
		}),
		now: func() time.Time { return time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC) },
	}
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set("userID", uint(7)) })
	engine.POST("/mail-providers/ses-identity-checks", h.SESIdentityCheck)
	return engine, &built
}

func checksByName(t *testing.T, data map[string]any) map[string]map[string]any {
	t.Helper()
	out := map[string]map[string]any{}
	for _, raw := range data["checks"].([]any) {
		check := raw.(map[string]any)
		out[check["check"].(string)] = check
	}
	return out
}

func TestOperatorSESIdentityCheckVerifiedDomainForDefaultAddress(t *testing.T) {
	reader := &fakeSESIdentityReader{identities: map[string]mailtransport.SESEmailIdentity{
		"mail.example.com": verifiedDomainIdentity(),
	}}
	engine, _ := newSESIdentityFixture(t, sesMailboxConfig(), reader)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", `{}`)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, "private, no-store", rec.Header().Get("Cache-Control"))
	assert.Equal(t, []string{"noreply@mail.example.com", "mail.example.com"}, reader.lookups)
	for _, secret := range []string{"AKIAEXAMPLEKEY", "super-secret-value", "session-token-value"} {
		assert.NotContains(t, rec.Body.String(), secret)
	}
	data := body["data"].(map[string]any)
	assert.Equal(t, "noreply@mail.example.com", data["address"])
	assert.Equal(t, "mail.example.com", data["domain"])
	assert.Equal(t, "us-east-1", data["region"])
	assert.Equal(t, "checked", data["outcome"])
	assert.Equal(t, true, data["sendable"])
	assert.Equal(t, "mail.example.com", data["identity"])
	assert.Equal(t, "domain", data["identity_type"])
	assert.Equal(t, "2026-12-09T10:00:00Z", data["checked_at"])
	checks := checksByName(t, data)
	require.Len(t, checks, 4)
	assert.Equal(t, "domain_identity_found", checks["identity"]["code"])
	assert.Equal(t, "verified", checks["verification"]["code"])
	assert.Equal(t, "pass", checks["dkim"]["status"])
	assert.Equal(t, "dkim_signing", checks["dkim"]["code"])
	assert.Empty(t, checks["dkim"]["records"])
	assert.Equal(t, "mail_from_verified", checks["mail_from"]["code"])
	assert.Equal(t, "bounce.mail.example.com", checks["mail_from"]["identity"])
}

func TestOperatorSESIdentityCheckVerifiedEmailIdentityWithoutDomain(t *testing.T) {
	reader := &fakeSESIdentityReader{identities: map[string]mailtransport.SESEmailIdentity{
		"ops@sub.example.co.uk": {IdentityType: "EMAIL_ADDRESS", VerifiedForSendingStatus: true, VerificationStatus: "SUCCESS"},
	}}
	engine, _ := newSESIdentityFixture(t, sesMailboxConfig(), reader)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks",
		`{"address":"ops@Sub.Example.co.uk"}`)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	// The parent walk stops at the registrable domain, never the public suffix.
	assert.Equal(t, []string{"ops@sub.example.co.uk", "sub.example.co.uk", "example.co.uk"}, reader.lookups)
	data := body["data"].(map[string]any)
	assert.Equal(t, true, data["sendable"])
	assert.Equal(t, "email_address", data["identity_type"])
	checks := checksByName(t, data)
	require.Len(t, checks, 3)
	assert.Equal(t, "email_identity_found", checks["identity"]["code"])
	assert.Equal(t, "verified", checks["verification"]["code"])
	assert.Equal(t, "warn", checks["dkim"]["status"])
	assert.Equal(t, "dkim_no_domain_identity", checks["dkim"]["code"])
}

func TestOperatorSESIdentityCheckUsesVerifiedParentDomain(t *testing.T) {
	reader := &fakeSESIdentityReader{identities: map[string]mailtransport.SESEmailIdentity{
		"example.com": verifiedDomainIdentity(),
	}}
	engine, _ := newSESIdentityFixture(t, sesMailboxConfig(), reader)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", `{}`)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, []string{"noreply@mail.example.com", "mail.example.com", "example.com"}, reader.lookups)
	data := body["data"].(map[string]any)
	assert.Equal(t, true, data["sendable"])
	assert.Equal(t, "example.com", data["identity"])
	assert.Equal(t, "parent_domain_identity_found", checksByName(t, data)["identity"]["code"])
}

func TestOperatorSESIdentityCheckNotFoundIsAResult(t *testing.T) {
	reader := &fakeSESIdentityReader{}
	engine, _ := newSESIdentityFixture(t, sesMailboxConfig(), reader)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks",
		`{"address":"hello@unverified.example"}`)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	data := body["data"].(map[string]any)
	assert.Equal(t, "checked", data["outcome"])
	assert.Equal(t, false, data["sendable"])
	assert.Equal(t, "", data["identity"])
	assert.Equal(t, "", data["identity_type"])
	checks := checksByName(t, data)
	require.Len(t, checks, 1)
	assert.Equal(t, "fail", checks["identity"]["status"])
	assert.Equal(t, "identity_missing", checks["identity"]["code"])
	assert.Equal(t, "unverified.example", checks["identity"]["identity"])
}

func TestOperatorSESIdentityCheckDKIMPendingSuggestsRecords(t *testing.T) {
	pending := verifiedDomainIdentity()
	pending.VerifiedForSendingStatus = false
	pending.VerificationStatus = "PENDING"
	pending.DKIMStatus = "PENDING"
	pending.DKIMTokens = []string{"abc123", "Bad Token", "def456"}
	pending.MailFromDomainStatus = "FAILED"
	pending.MailFromBehaviorOnMX = "REJECT_MESSAGE"
	reader := &fakeSESIdentityReader{identities: map[string]mailtransport.SESEmailIdentity{"mail.example.com": pending}}
	engine, _ := newSESIdentityFixture(t, sesMailboxConfig(), reader)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", `{}`)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	data := body["data"].(map[string]any)
	assert.Equal(t, false, data["sendable"])
	checks := checksByName(t, data)
	assert.Equal(t, "domain_verification_pending", checks["verification"]["code"])
	assert.Equal(t, "warn", checks["dkim"]["status"])
	assert.Equal(t, "dkim_pending", checks["dkim"]["code"])
	assert.Equal(t, []any{
		map[string]any{"type": "CNAME", "name": "abc123._domainkey.mail.example.com", "value": "abc123.dkim.amazonses.com"},
		map[string]any{"type": "CNAME", "name": "def456._domainkey.mail.example.com", "value": "def456.dkim.amazonses.com"},
	}, checks["dkim"]["records"])
	assert.Equal(t, "fail", checks["mail_from"]["status"])
	assert.Equal(t, "mail_from_failed", checks["mail_from"]["code"])
	assert.Equal(t, []any{
		map[string]any{"type": "MX", "name": "bounce.mail.example.com", "value": "10 feedback-smtp.us-east-1.amazonses.com"},
		map[string]any{"type": "TXT", "name": "bounce.mail.example.com", "value": "v=spf1 include:amazonses.com ~all"},
	}, checks["mail_from"]["records"])
}

func TestOperatorSESIdentityCheckSigningDisabledAndDefaultMailFrom(t *testing.T) {
	identity := verifiedDomainIdentity()
	identity.DKIMSigningEnabled = false
	identity.MailFromDomain = ""
	reader := &fakeSESIdentityReader{identities: map[string]mailtransport.SESEmailIdentity{"mail.example.com": identity}}
	engine, _ := newSESIdentityFixture(t, sesMailboxConfig(), reader)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", `{}`)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	checks := checksByName(t, body["data"].(map[string]any))
	assert.Equal(t, "dkim_signing_disabled", checks["dkim"]["code"])
	assert.Equal(t, "info", checks["mail_from"]["status"])
	assert.Equal(t, "mail_from_default", checks["mail_from"]["code"])
}

func TestOperatorSESIdentityCheckNotConfiguredMakesNoLookup(t *testing.T) {
	cfg := sesMailboxConfig()
	cfg.SESAccessKeyID = ""
	reader := &fakeSESIdentityReader{}
	engine, built := newSESIdentityFixture(t, cfg, reader)
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", `{}`)

	require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
	assert.Equal(t, "MAILBOX.PROVIDER_NOT_CONFIGURED", body["error_code"])
	assert.Zero(t, *built)
	assert.Empty(t, reader.lookups)
}

func TestOperatorSESIdentityCheckProviderErrors(t *testing.T) {
	t.Run("a provider refusal is a rejected result", func(t *testing.T) {
		reader := &fakeSESIdentityReader{errs: map[string]error{"noreply@mail.example.com": &mailtransport.Error{
			Code: "ses.access_denied_exception", Responded: true, StatusCode: http.StatusForbidden,
		}}}
		engine, _ := newSESIdentityFixture(t, sesMailboxConfig(), reader)
		rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", `{}`)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		data := body["data"].(map[string]any)
		assert.Equal(t, "rejected", data["outcome"])
		assert.Equal(t, "ses.access_denied_exception", data["provider_code"])
		assert.Equal(t, float64(http.StatusForbidden), data["provider_status"])
		assert.Equal(t, false, data["sendable"])
		assert.Empty(t, data["checks"])
		assert.Len(t, reader.lookups, 1)
	})
	t.Run("no answer is unavailable", func(t *testing.T) {
		reader := &fakeSESIdentityReader{errs: map[string]error{"mail.example.com": &mailtransport.Error{Code: "transport.unreachable"}}}
		engine, _ := newSESIdentityFixture(t, sesMailboxConfig(), reader)
		rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", `{}`)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		data := body["data"].(map[string]any)
		assert.Equal(t, "unavailable", data["outcome"])
		assert.Equal(t, "transport.unreachable", data["provider_code"])
	})
}

func TestOperatorSESIdentityCheckValidatesAddress(t *testing.T) {
	engine, built := newSESIdentityFixture(t, sesMailboxConfig(), &fakeSESIdentityReader{})
	for _, body := range []string{`{"address":"not-an-address"}`, `{"address":"A <a@example.com>"}`} {
		rec, decoded := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", body)
		assert.Equal(t, http.StatusUnprocessableEntity, rec.Code, body)
		assert.Equal(t, "COMMON.VALIDATION_FAILED", decoded["error_code"], body)
	}
	rec, _ := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", `[]`)
	assert.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Zero(t, *built)
}

func TestOperatorSESIdentityCheckIsRateLimited(t *testing.T) {
	engine, _ := newSESIdentityFixture(t, sesMailboxConfig(), &fakeSESIdentityReader{})
	for range operatorSESIdentityChecksPerMinute {
		rec, _ := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", `{}`)
		require.Equal(t, http.StatusOK, rec.Code)
	}
	rec, body := serveJSON(t, engine, http.MethodPost, "/mail-providers/ses-identity-checks", `{}`)
	assert.Equal(t, http.StatusTooManyRequests, rec.Code)
	assert.Equal(t, "COMMON.RATE_LIMITED", body["error_code"])
	assert.NotEmpty(t, rec.Header().Get("Retry-After"))
}
