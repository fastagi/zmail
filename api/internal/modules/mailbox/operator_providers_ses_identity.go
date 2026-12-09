package mailbox

import (
	"context"
	"errors"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/net/publicsuffix"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
	auditstarter "github.com/fastagi/zmail/api/internal/modules/audit"
	"github.com/fastagi/zmail/api/pkg/handler"
	"github.com/fastagi/zmail/api/pkg/response"
)

const (
	// operatorSESIdentityChecksPerMinute bounds the identity checks of one operator; each check
	// makes up to maxSESIdentityLookups SES calls, and SES throttles identity reads per account.
	operatorSESIdentityChecksPerMinute = 5
	ruleOperatorSESIdentityCheck       = "operator_mail_provider_ses_identity_check"
	operatorSESIdentityCheckTimeout    = 10 * time.Second
	// maxSESIdentityDomains bounds the domain and parent-domain lookups after the address.
	maxSESIdentityDomains = 3

	sesIdentityOutcomeChecked     = "checked"
	sesIdentityOutcomeRejected    = "rejected"
	sesIdentityOutcomeUnavailable = "unavailable"

	sesIdentityTypeEmail  = "email_address"
	sesIdentityTypeDomain = "domain"

	sesCheckPass = "pass"
	sesCheckInfo = "info"
	sesCheckWarn = "warn"
	sesCheckFail = "fail"
)

// sesDKIMTokenPattern accepts the DNS-label tokens Easy DKIM issues, so no provider text reaches a
// DNS record suggestion unchecked.
var sesDKIMTokenPattern = regexp.MustCompile(`^[a-z0-9]{1,63}$`)

func newOperatorSESIdentityCheckLimit(limits *ratelimit.Stores) ratelimit.Store {
	if limits == nil {
		limits = ratelimit.NewMemoryStores()
	}
	return limits.New(ratelimit.Rule{
		Name: ruleOperatorSESIdentityCheck, Max: operatorSESIdentityChecksPerMinute, Window: time.Minute,
	})
}

type operatorSESIdentityCheckRequest struct {
	Address string `json:"address" binding:"omitempty,email,max=254"`
}

type operatorSESDNSRecord struct {
	Type  string `json:"type"`
	Name  string `json:"name"`
	Value string `json:"value"`
}

type operatorSESIdentityCheckItem struct {
	Check    string `json:"check"`
	Status   string `json:"status"`
	Code     string `json:"code"`
	Identity string `json:"identity"`
	// fastbuild:bounded-list max=5 reason=ses_dkim_and_mail_from_records
	Records []operatorSESDNSRecord `json:"records"`
}

type operatorSESIdentityCheckResponse struct {
	Address        string `json:"address"`
	Domain         string `json:"domain"`
	Region         string `json:"region"`
	Outcome        string `json:"outcome"`
	ProviderCode   string `json:"provider_code"`
	ProviderStatus int    `json:"provider_status"`
	Sendable       bool   `json:"sendable"`
	Identity       string `json:"identity"`
	IdentityType   string `json:"identity_type"`
	// fastbuild:bounded-list max=4 reason=fixed_ses_identity_check_set
	Checks    []operatorSESIdentityCheckItem `json:"checks"`
	CheckedAt time.Time                      `json:"checked_at"`
}

// sesIdentityLookup is one SES identity read: found is false when SES has no such identity.
type sesIdentityLookup struct {
	name     string
	found    bool
	identity mailtransport.SESEmailIdentity
}

// SESIdentityCheck serves POST /v1/operator/mail-providers/ses-identity-checks. It reads the SES
// email identity for one From address, then its domain and parent domains, and answers whether
// SES will send from it and what to fix. A missing identity is a result, not an API error.
func (h *OperatorProvidersHandler) SESIdentityCheck(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	var req operatorSESIdentityCheckRequest
	if !handler.BindJSON(c, &req) {
		return
	}
	address := "noreply@" + h.mailbox.Domain
	if strings.TrimSpace(req.Address) != "" {
		var ok bool
		if address, ok = singleAddress(req.Address); !ok {
			response.ValidationFailed(c, map[string][]string{"address": {"address must be one email address"}})
			return
		}
	}
	at := strings.LastIndexByte(address, '@')
	domainName := ""
	if at > 0 {
		domainName = strings.TrimSuffix(strings.ToLower(address[at+1:]), ".")
	}
	if domainName == "" || !strings.Contains(domainName, ".") {
		response.ValidationFailed(c, map[string][]string{"address": {"address must have a domain"}})
		return
	}
	// SES identity names are case-insensitive in the domain; the local part is kept as given.
	address = address[:at] + "@" + domainName
	operatorID, ok := handler.GetUserID(c)
	if !ok {
		return
	}
	var reader mailtransport.SESIdentityReader
	if h.configured(config.MailboxProviderSES) && h.newSESIdentityReader != nil {
		reader = h.newSESIdentityReader(h.mailbox)
	}
	if reader == nil {
		abortSESNotConfigured(c)
		return
	}
	if h.identityLimit != nil {
		allowed, _, resetAt := h.identityLimit.Take(c.Request.Context(), strconv.FormatUint(uint64(operatorID), 10))
		if !allowed {
			retryAfter := max(1, int(math.Ceil(time.Until(resetAt).Seconds())))
			c.Header("Retry-After", strconv.Itoa(retryAfter))
			response.AbortWithCode(c, http.StatusTooManyRequests, response.ErrorCodeRateLimited,
				"Too many SES identity checks; try again shortly")
			return
		}
	}

	nowFn := h.now
	if nowFn == nil {
		nowFn = time.Now
	}
	resp := operatorSESIdentityCheckResponse{
		Address:   address,
		Domain:    domainName,
		Region:    h.mailbox.SESRegion,
		Checks:    []operatorSESIdentityCheckItem{},
		CheckedAt: nowFn().UTC(),
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), operatorSESIdentityCheckTimeout)
	defer cancel()

	emailLookup, err := lookupSESIdentity(ctx, reader, address)
	var domainLookup sesIdentityLookup
	if err == nil {
		for _, candidate := range sesIdentityDomains(domainName) {
			domainLookup, err = lookupSESIdentity(ctx, reader, candidate)
			if err != nil || domainLookup.found {
				break
			}
		}
	}
	var transportErr *mailtransport.Error
	switch {
	case err == nil:
		resp.Outcome = sesIdentityOutcomeChecked
		evaluateSESIdentity(&resp, emailLookup, domainLookup)
	case errors.Is(err, mailtransport.ErrNotConfigured):
		abortSESNotConfigured(c)
		return
	case errors.As(err, &transportErr) && transportErr.Responded:
		resp.Outcome = sesIdentityOutcomeRejected
		resp.ProviderCode = transportErr.Code
		resp.ProviderStatus = transportErr.StatusCode
	default:
		resp.Outcome = sesIdentityOutcomeUnavailable
		if transportErr != nil {
			resp.ProviderCode = transportErr.Code
		}
	}

	auditResult := domain.AuditResultSuccess
	if resp.Outcome != sesIdentityOutcomeChecked {
		auditResult = domain.AuditResultFailure
	}
	auditstarter.RecordChange(c.Request.Context(), auditstarter.Change{
		Action:     "identity_check",
		Resource:   "mail_providers",
		TargetType: "mail_provider",
		TargetID:   config.MailboxProviderSES,
		Result:     auditResult,
		Metadata: map[string]any{
			"provider":      config.MailboxProviderSES,
			"outcome":       resp.Outcome,
			"sendable":      resp.Sendable,
			"identity_type": resp.IdentityType,
			"provider_code": resp.ProviderCode,
		},
	})
	response.Success(c, resp)
}

func abortSESNotConfigured(c *gin.Context) {
	response.AbortWithCode(c, http.StatusConflict, domain.CodeMailProviderNotConfigured,
		"The ses provider is not configured on this instance")
}

func lookupSESIdentity(ctx context.Context, reader mailtransport.SESIdentityReader, name string) (sesIdentityLookup, error) {
	identity, err := reader.GetEmailIdentity(ctx, name)
	switch {
	case err == nil:
		return sesIdentityLookup{name: name, found: true, identity: identity}, nil
	case errors.Is(err, mailtransport.ErrSESIdentityNotFound):
		return sesIdentityLookup{name: name}, nil
	default:
		return sesIdentityLookup{name: name}, err
	}
}

// sesIdentityDomains lists the domain and its parents up to the registrable domain, nearest
// first: SES sends from a subdomain of a verified domain without a separate identity.
func sesIdentityDomains(domainName string) []string {
	out := []string{domainName}
	apex, err := publicsuffix.EffectiveTLDPlusOne(domainName)
	if err != nil {
		return out
	}
	for current := domainName; current != apex && len(out) < maxSESIdentityDomains; {
		dot := strings.IndexByte(current, '.')
		if dot < 0 {
			break
		}
		current = current[dot+1:]
		out = append(out, current)
	}
	return out
}

// evaluateSESIdentity turns the address and domain lookups into the identity, verification,
// DKIM, and MAIL FROM checks.
func evaluateSESIdentity(resp *operatorSESIdentityCheckResponse, email, domainIdentity sesIdentityLookup) {
	emailVerified := email.found && email.identity.VerifiedForSendingStatus
	domainVerified := domainIdentity.found && domainIdentity.identity.VerifiedForSendingStatus
	resp.Sendable = emailVerified || domainVerified

	var matched sesIdentityLookup
	switch {
	case emailVerified, email.found && !domainVerified:
		matched = email
		resp.IdentityType = sesIdentityTypeEmail
	case domainIdentity.found:
		matched = domainIdentity
		resp.IdentityType = sesIdentityTypeDomain
	}
	resp.Identity = matched.name

	if !matched.found {
		resp.Checks = append(resp.Checks, sesCheck("identity", sesCheckFail, "identity_missing", resp.Domain))
		return
	}
	identityCode := "email_identity_found"
	if resp.IdentityType == sesIdentityTypeDomain {
		identityCode = "domain_identity_found"
		if matched.name != resp.Domain {
			identityCode = "parent_domain_identity_found"
		}
	}
	resp.Checks = append(resp.Checks,
		sesCheck("identity", sesCheckPass, identityCode, matched.name),
		sesVerificationCheck(matched, resp.IdentityType))

	if !domainIdentity.found {
		// An address identity alone sends without the domain's DKIM signature or MAIL FROM.
		resp.Checks = append(resp.Checks, sesCheck("dkim", sesCheckWarn, "dkim_no_domain_identity", resp.Domain))
		return
	}
	resp.Checks = append(resp.Checks,
		sesDKIMCheck(domainIdentity),
		sesMailFromCheck(domainIdentity, resp.Region))
}

func sesCheck(check, status, code, identity string) operatorSESIdentityCheckItem {
	return operatorSESIdentityCheckItem{
		Check: check, Status: status, Code: code, Identity: identity, Records: []operatorSESDNSRecord{},
	}
}

func sesVerificationCheck(matched sesIdentityLookup, identityType string) operatorSESIdentityCheckItem {
	if matched.identity.VerifiedForSendingStatus {
		return sesCheck("verification", sesCheckPass, "verified", matched.name)
	}
	switch strings.ToUpper(matched.identity.VerificationStatus) {
	case "PENDING":
		if identityType == sesIdentityTypeEmail {
			return sesCheck("verification", sesCheckWarn, "email_verification_pending", matched.name)
		}
		return sesCheck("verification", sesCheckWarn, "domain_verification_pending", matched.name)
	case "TEMPORARY_FAILURE":
		return sesCheck("verification", sesCheckWarn, "verification_temporary_failure", matched.name)
	case "FAILED":
		return sesCheck("verification", sesCheckFail, "verification_failed", matched.name)
	default:
		return sesCheck("verification", sesCheckFail, "verification_not_started", matched.name)
	}
}

func sesDKIMCheck(lookup sesIdentityLookup) operatorSESIdentityCheckItem {
	identity := lookup.identity
	var item operatorSESIdentityCheckItem
	switch strings.ToUpper(identity.DKIMStatus) {
	case "SUCCESS":
		if identity.DKIMSigningEnabled {
			return sesCheck("dkim", sesCheckPass, "dkim_signing", lookup.name)
		}
		return sesCheck("dkim", sesCheckWarn, "dkim_signing_disabled", lookup.name)
	case "PENDING":
		item = sesCheck("dkim", sesCheckWarn, "dkim_pending", lookup.name)
	case "FAILED", "TEMPORARY_FAILURE":
		item = sesCheck("dkim", sesCheckFail, "dkim_failed", lookup.name)
	default:
		item = sesCheck("dkim", sesCheckWarn, "dkim_not_started", lookup.name)
	}
	// Easy DKIM selectors are published as CNAMEs; bring-your-own DKIM keys are not.
	if !strings.EqualFold(identity.DKIMSigningOrigin, "EXTERNAL") {
		for _, token := range identity.DKIMTokens {
			if !sesDKIMTokenPattern.MatchString(token) {
				continue
			}
			item.Records = append(item.Records, operatorSESDNSRecord{
				Type:  "CNAME",
				Name:  token + "._domainkey." + lookup.name,
				Value: token + ".dkim.amazonses.com",
			})
		}
	}
	return item
}

func sesMailFromCheck(lookup sesIdentityLookup, region string) operatorSESIdentityCheckItem {
	identity := lookup.identity
	mailFrom := strings.ToLower(strings.TrimSpace(identity.MailFromDomain))
	if mailFrom == "" {
		return sesCheck("mail_from", sesCheckInfo, "mail_from_default", lookup.name)
	}
	var item operatorSESIdentityCheckItem
	switch strings.ToUpper(identity.MailFromDomainStatus) {
	case "SUCCESS":
		return sesCheck("mail_from", sesCheckPass, "mail_from_verified", mailFrom)
	case "PENDING":
		item = sesCheck("mail_from", sesCheckWarn, "mail_from_pending", mailFrom)
	default:
		// With REJECT_MESSAGE a failed MAIL FROM domain stops sending; otherwise SES falls back
		// to its own MAIL FROM domain.
		status := sesCheckWarn
		if strings.EqualFold(identity.MailFromBehaviorOnMX, "REJECT_MESSAGE") {
			status = sesCheckFail
		}
		item = sesCheck("mail_from", status, "mail_from_failed", mailFrom)
	}
	if region = strings.ToLower(strings.TrimSpace(region)); region != "" {
		item.Records = append(item.Records, operatorSESDNSRecord{
			Type: "MX", Name: mailFrom, Value: "10 feedback-smtp." + region + ".amazonses.com",
		})
	}
	item.Records = append(item.Records, operatorSESDNSRecord{
		Type: "TXT", Name: mailFrom, Value: "v=spf1 include:amazonses.com ~all",
	})
	return item
}
