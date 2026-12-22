package mailbox

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
)

const (
	// pendingExternalDNSDomainLifetime is how long an unverified own-DNS claim stays open before
	// automatic expiry and SES identity cleanup.
	pendingExternalDNSDomainLifetime = 14 * 24 * time.Hour
	// verifiedExternalDNSAuditInterval is how often verified own-DNS domains are re-checked for
	// DNS drift or ownership token revocation.
	verifiedExternalDNSAuditInterval = 24 * time.Hour
	// sesCleanupTimeout bounds removing an SES domain identity on deletion or expiry.
	sesCleanupTimeout = 30 * time.Second
)

func (s *service) cloudflareDomainsEnabled() bool {
	return s.settings.CustomDomainsEnabled && s.domains != nil && s.zones != nil && s.domainProvider != nil
}

func (s *service) sesOwnDNSEnabled() bool {
	return s.settings.SESOwnDNSEnabled && s.domains != nil && s.sesIdentity != nil && s.settings.SESRegion != ""
}

// defaultDNSMode is how a new domain is onboarded when the request names no mode: Cloudflare zones
// when the instance has them, otherwise own DNS verified through SES. Empty keeps the Cloudflare
// flow, which also answers ErrMailDomainsDisabled when neither mode is on.
func (s *service) defaultDNSMode() domain.MailDomainDNSMode {
	if !s.cloudflareDomainsEnabled() && s.sesOwnDNSEnabled() {
		return domain.MailDomainDNSModeExternalDNSSES
	}
	return ""
}

// Custom domain onboarding modes reported to clients.
const (
	customDomainModeCloudflare = "cloudflare"
	customDomainModeOwnDNS     = "own_dns"
	customDomainModeNone       = "none"
)

// CustomDomainMode tells clients how ConnectMailDomainPort will onboard a new domain.
func (s *service) CustomDomainMode() string {
	switch {
	case !s.CustomDomainsEnabled():
		return customDomainModeNone
	case s.defaultDNSMode() == domain.MailDomainDNSModeExternalDNSSES:
		return customDomainModeOwnDNS
	default:
		return customDomainModeCloudflare
	}
}

func (s *service) requireCloudflareDomains() error {
	if !s.cloudflareDomainsEnabled() {
		return ErrMailDomainsDisabled
	}
	return nil
}

func (s *service) requireSESOwnDNS() error {
	if !s.sesOwnDNSEnabled() {
		return ErrMailDomainsDisabled
	}
	return nil
}

// usesCloudflareRouting reports whether a domain needs per-mailbox Cloudflare Email Routing rules.
func usesCloudflareRouting(mailDomain *domain.MailDomain) bool {
	return mailDomain != nil && receives(mailDomain) && mailDomain.DNSMode != domain.MailDomainDNSModeExternalDNSSES
}

// newVerificationToken generates a cryptographically random 256-bit base64url token (43 chars)
// unique to one (organization, domain) claim.
func newVerificationToken() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

// isAncestorOrDescendant reports whether a and b are equal or nested under each other.
func isAncestorOrDescendant(a, b string) bool {
	a = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(a)), ".")
	b = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(b)), ".")
	return a == b || strings.HasSuffix(a, "."+b) || strings.HasSuffix(b, "."+a)
}

// ensureCloudflareDomainAvailable checks whether name may be claimed via a Cloudflare mode.
// Never-verified external_dns_ses claims from other organizations do not squat Cloudflare onboarding.
func (s *service) ensureCloudflareDomainAvailable(ctx context.Context, organizationID uint, name string) error {
	existingClaims, err := s.domains.ListDomainsByName(ctx, name)
	if err != nil {
		return err
	}
	for _, existing := range existingClaims {
		if existing.Status == domain.MailDomainStatusVerified ||
			existing.VerifiedAt != nil ||
			existing.DNSMode != domain.MailDomainDNSModeExternalDNSSES ||
			existing.OrganizationID == organizationID {
			return ErrMailDomainTaken
		}
	}
	return nil
}

// storeDomainCheck persists a Cloudflare domain check result. When SESOwnDNSEnabled is off,
// behavior stays byte-for-byte identical via UpdateDomain; when enabled, verified Cloudflare
// domains use VerifyDomain so competing unverified own-DNS claims are pruned atomically.
func (s *service) storeDomainCheck(ctx context.Context, mailDomain *domain.MailDomain, verified bool) error {
	if verified && s.sesOwnDNSEnabled() {
		return s.domains.VerifyDomain(ctx, mailDomain)
	}
	return s.domains.UpdateDomain(ctx, mailDomain)
}

// ConnectMailDomainWithMode connects a custom domain using the requested DNS onboarding mode.
// When dnsMode is empty, it defaults to the existing Cloudflare flow for backwards compatibility.
func (s *service) ConnectMailDomainWithMode(
	ctx context.Context,
	organizationID, createdBy uint,
	name string,
	capability domain.MailDomainCapability,
	dnsMode domain.MailDomainDNSMode,
) (*domain.MailDomain, error) {
	switch dnsMode {
	case "", domain.MailDomainDNSModeCloudflareOperator, domain.MailDomainDNSModeCloudflareManaged:
		return s.ConnectMailDomain(ctx, organizationID, createdBy, name, capability)
	case domain.MailDomainDNSModeExternalDNSSES:
		return s.connectExternalDNSMailDomain(ctx, organizationID, createdBy, name, capability)
	default:
		return nil, ErrMailDomainInvalid
	}
}

// connectExternalDNSMailDomain claims a domain under external_dns_ses mode. It enforces the
// cross-org ancestor/descendant block, per-org pending cap, cryptographic token generation, and
// chooses single-screen SES provisioning when no competing claim or SES identity exists, falling
// back to Stage-1-only token verification otherwise.
func (s *service) connectExternalDNSMailDomain(
	ctx context.Context,
	organizationID, createdBy uint,
	rawName string,
	capability domain.MailDomainCapability,
) (*domain.MailDomain, error) {
	if err := s.requireSESOwnDNS(); err != nil {
		return nil, err
	}
	name, err := s.normalizeDomainName(rawName)
	if err != nil {
		return nil, err
	}
	switch capability {
	case "":
		capability = domain.MailDomainSendReceive
	case domain.MailDomainSendReceive, domain.MailDomainSendOnly:
	default:
		return nil, ErrMailDomainInvalid
	}
	apex, err := apexDomain(name)
	if err != nil {
		return nil, err
	}
	if checkCrossOrgHierarchyErr := s.checkCrossOrgHierarchy(ctx, organizationID, name, apex); checkCrossOrgHierarchyErr != nil {
		return nil, checkCrossOrgHierarchyErr
	}
	if enforcePendingExternalDNSCApErr := s.enforcePendingExternalDNSCap(ctx, organizationID); enforcePendingExternalDNSCApErr != nil {
		return nil, enforcePendingExternalDNSCApErr
	}
	existingClaims, err := s.domains.ListDomainsByName(ctx, name)
	if err != nil {
		return nil, err
	}
	hasCompetingClaim := false
	for _, existing := range existingClaims {
		if existing.Status == domain.MailDomainStatusVerified || existing.VerifiedAt != nil || existing.OrganizationID == organizationID {
			return nil, ErrMailDomainTaken
		}
		hasCompetingClaim = true
	}
	token, err := newVerificationToken()
	if err != nil {
		return nil, err
	}
	region := s.settings.SESRegion
	mailDomain := &domain.MailDomain{
		OrganizationID:    organizationID,
		Name:              name,
		ZoneName:          apex,
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		InboundTransition: domain.MailDomainInboundTransitionNone,
		VerificationToken: token,
		SESRegion:         region,
		Capability:        capability,
		Status:            domain.MailDomainStatusPending,
		CreatedBy:         createdBy,
	}

	// Single-screen UX: provision SES identity immediately only when no competing claim and no
	// existing SES identity exist for this domain. Otherwise use Stage-1-first (token gate).
	stageOneOnly := hasCompetingClaim
	if !stageOneOnly {
		_, getErr := s.sesIdentity.GetDomainIdentity(ctx, name)
		if getErr == nil {
			stageOneOnly = true
		} else if !errors.Is(getErr, mailtransport.ErrSESIdentityNotFound) {
			return nil, providerError(getErr)
		}
	}
	if !stageOneOnly {
		identity, createErr := s.provisionSESIdentity(ctx, name)
		if createErr != nil {
			return nil, providerError(createErr)
		}
		mailDomain.SESDKIMTokens = identity.DKIMTokens
	}
	mailDomain.Records = initialExternalDNSRecords(mailDomain, apex)
	if err := s.domains.CreateDomain(ctx, mailDomain, domain.MaxMailDomainsPerOrganization); err != nil {
		if !stageOneOnly {
			s.cleanupSESIdentityIfUnused(ctx, name)
		}
		return nil, err
	}
	return s.present(ctx, mailDomain)
}

// checkCrossOrgHierarchy refuses when another organization owns (verified or previously verified)
// a domain equal to, an ancestor of, or a descendant of name.
func (s *service) checkCrossOrgHierarchy(ctx context.Context, organizationID uint, name, _ string) error {
	conflict, err := s.domains.HasCrossOrgHierarchyConflict(ctx, organizationID, name)
	if err != nil {
		return err
	}
	if conflict {
		return ErrMailDomainTaken
	}
	return nil
}

func (s *service) enforcePendingExternalDNSCap(ctx context.Context, organizationID uint) error {
	owned, err := s.domains.ListDomains(ctx, organizationID)
	if err != nil {
		return err
	}
	pendingCount := 0
	for _, d := range owned {
		if d.DNSMode == domain.MailDomainDNSModeExternalDNSSES &&
			d.Status == domain.MailDomainStatusPending &&
			d.VerifiedAt == nil {
			pendingCount++
		}
	}
	if pendingCount >= domain.MaxPendingExternalDNSDomainsPerOrganization {
		return ErrMailDomainLimitReached
	}
	return nil
}

func (s *service) provisionSESIdentity(ctx context.Context, domainName string) (mailtransport.SESDomainIdentity, error) {
	identity, err := s.sesIdentity.CreateDomainIdentity(ctx, domainName)
	if err != nil {
		return mailtransport.SESDomainIdentity{}, err
	}
	if err := s.sesIdentity.SetMailFrom(ctx, domainName, sesMailFromDomain(domainName)); err != nil {
		s.cleanupSESIdentityIfUnused(ctx, domainName)
		return mailtransport.SESDomainIdentity{}, err
	}
	return identity, nil
}

// initialExternalDNSRecords builds the initial missing record checklist shown immediately after
// connecting an external_dns_ses domain without blocking on live DNS lookups.
func initialExternalDNSRecords(mailDomain *domain.MailDomain, apex string) []domain.MailDomainRecord {
	records := []domain.MailDomainRecord{
		{
			Purpose:      domain.MailDomainRecordPurposeVerification,
			Type:         "TXT",
			Name:         externalDNSVerifyPrefix + mailDomain.Name,
			RelativeName: relativeDNSName(externalDNSVerifyPrefix+mailDomain.Name, apex),
			Content:      externalDNSVerifyTag + mailDomain.VerificationToken,
			Status:       domain.MailDomainRecordMissing,
		},
	}
	if len(mailDomain.SESDKIMTokens) == 0 {
		return records
	}
	if receives(mailDomain) {
		records = append(records, domain.MailDomainRecord{
			Purpose:      domain.MailDomainRecordReceiving,
			Type:         "MX",
			Name:         mailDomain.Name,
			RelativeName: relativeDNSName(mailDomain.Name, apex),
			Content:      sesInboundMXHost(mailDomain.SESRegion),
			Priority:     externalDNSMXPriority,
			Status:       domain.MailDomainRecordMissing,
		})
	}
	for _, tok := range mailDomain.SESDKIMTokens {
		dkimName := tok + "._domainkey." + mailDomain.Name
		records = append(records, domain.MailDomainRecord{
			Purpose:      domain.MailDomainRecordSending,
			Type:         "CNAME",
			Name:         dkimName,
			RelativeName: relativeDNSName(dkimName, apex),
			Content:      tok + ".dkim.amazonses.com",
			Status:       domain.MailDomainRecordMissing,
		})
	}
	bounceDomain := sesMailFromDomain(mailDomain.Name)
	bounceRel := relativeDNSName(bounceDomain, apex)
	records = append(records,
		domain.MailDomainRecord{
			Purpose:      domain.MailDomainRecordSending,
			Type:         "MX",
			Name:         bounceDomain,
			RelativeName: bounceRel,
			Content:      sesFeedbackMXHost(mailDomain.SESRegion),
			Priority:     externalDNSMXPriority,
			Status:       domain.MailDomainRecordMissing,
		},
		domain.MailDomainRecord{
			Purpose:      domain.MailDomainRecordSending,
			Type:         "TXT",
			Name:         bounceDomain,
			RelativeName: bounceRel,
			Content:      externalDNSAmazonSPF,
			Status:       domain.MailDomainRecordMissing,
		},
		domain.MailDomainRecord{
			Purpose:      domain.MailDomainRecordSending,
			Type:         "TXT",
			Name:         mailDomain.Name,
			RelativeName: relativeDNSName(mailDomain.Name, apex),
			Content:      externalDNSAmazonSPF,
			Status:       domain.MailDomainRecordMissing,
		},
		domain.MailDomainRecord{
			Purpose:      domain.MailDomainRecordDMARC,
			Type:         "TXT",
			Name:         "_dmarc." + mailDomain.Name,
			RelativeName: relativeDNSName("_dmarc."+mailDomain.Name, apex),
			Content:      externalDNSDefaultDMARC,
			Status:       domain.MailDomainRecordMissing,
		},
	)
	return records
}

// checkExternalDNSMailDomain evaluates an external_dns_ses domain via public DNS + SES identity
// status, advances Stage-1 claims into SES provisioning once _zmail-verify passes, verifies or
// regresses status, and presents the updated domain.
func (s *service) checkExternalDNSMailDomain(ctx context.Context, mailDomain *domain.MailDomain) (*domain.MailDomain, error) {
	if err := s.requireSESOwnDNS(); err != nil {
		return nil, err
	}
	checked, err := s.checkExternalDNS(ctx, mailDomain, false)
	if err != nil {
		return nil, err
	}
	return s.present(ctx, checked)
}

// checkExternalDNS runs the verification/drift check for an external_dns_ses domain. When
// driftAudit is true, transient DNS or SES errors do not regress an already-verified domain.
func (s *service) checkExternalDNS(ctx context.Context, mailDomain *domain.MailDomain, driftAudit bool) (*domain.MailDomain, error) {
	now := s.now().UTC()
	wasVerified := mailDomain.Status == domain.MailDomainStatusVerified
	apex, err := apexDomain(mailDomain.Name)
	if err != nil {
		return nil, err
	}
	if err := s.checkCrossOrgHierarchy(ctx, mailDomain.OrganizationID, mailDomain.Name, apex); err != nil {
		return nil, err
	}
	if mailDomain.SESRegion == "" {
		mailDomain.SESRegion = s.settings.SESRegion
	}

	// Stage-1-first claims have no DKIM tokens until ownership proof passes.
	var sesIdentity *mailtransport.SESDomainIdentity
	if len(mailDomain.SESDKIMTokens) == 0 {
		verifyRec, verifyErr := verifyOwnershipToken(ctx, s.publicDNS, mailDomain.Name, apex, mailDomain.VerificationToken)
		if verifyErr != nil {
			return s.storeExternalDNSFailure(ctx, mailDomain, now, verifyErr, driftAudit, wasVerified)
		}
		if verifyRec.Status != domain.MailDomainRecordOK {
			mailDomain.Records = []domain.MailDomainRecord{verifyRec}
			mailDomain.CheckedAt = &now
			mailDomain.Status = domain.MailDomainStatusPending
			mailDomain.LastError = ""
			mailDomain.LastErrorCode = ""
			return s.persistExternalDNSPending(ctx, mailDomain, wasVerified)
		}
		identity, provErr := s.ensureSESIdentity(ctx, mailDomain.Name)
		if provErr != nil {
			return s.storeExternalDNSFailure(ctx, mailDomain, now, provErr, driftAudit, wasVerified)
		}
		mailDomain.SESDKIMTokens = identity.DKIMTokens
		sesIdentity = &identity
	} else {
		identity, getErr := s.sesIdentity.GetDomainIdentity(ctx, mailDomain.Name)
		if getErr != nil {
			if errors.Is(getErr, mailtransport.ErrSESIdentityNotFound) {
				// Identity disappeared out-of-band. During explicit/pending checks, re-provision
				// once _zmail-verify ownership proof passes so the owner is never trapped forever.
				if !driftAudit {
					verifyRec, verifyErr := verifyOwnershipToken(ctx, s.publicDNS, mailDomain.Name, apex, mailDomain.VerificationToken)
					if verifyErr != nil {
						return s.storeExternalDNSFailure(ctx, mailDomain, now, verifyErr, driftAudit, wasVerified)
					}
					if verifyRec.Status == domain.MailDomainRecordOK {
						reprovisioned, provErr := s.provisionSESIdentity(ctx, mailDomain.Name)
						if provErr != nil {
							return s.storeExternalDNSFailure(ctx, mailDomain, now, provErr, driftAudit, wasVerified)
						}
						mailDomain.SESDKIMTokens = reprovisioned.DKIMTokens
						sesIdentity = &reprovisioned
					}
				}
			} else {
				return s.storeExternalDNSFailure(ctx, mailDomain, now, getErr, driftAudit, wasVerified)
			}
		} else {
			if len(identity.DKIMTokens) > 0 {
				mailDomain.SESDKIMTokens = identity.DKIMTokens
			}
			sesIdentity = &identity
		}
	}

	eval, evalErr := evaluateExternalDNS(ctx, s.publicDNS, mailDomain, apex, sesIdentity)
	if evalErr != nil {
		return s.storeExternalDNSFailure(ctx, mailDomain, now, evalErr, driftAudit, wasVerified)
	}
	mailDomain.Records = eval.Records
	mailDomain.CheckedAt = &now

	if eval.AllRecordsOK {
		if err := s.checkCrossOrgHierarchy(ctx, mailDomain.OrganizationID, mailDomain.Name, apex); err != nil {
			return nil, err
		}
		mailDomain.Status = domain.MailDomainStatusVerified
		mailDomain.LastError = ""
		mailDomain.LastErrorCode = ""
		if mailDomain.VerifiedAt == nil {
			mailDomain.VerifiedAt = &now
		}
		if err := s.domains.VerifyDomain(ctx, mailDomain); err != nil {
			return nil, err
		}
		return mailDomain, nil
	}

	mailDomain.Status = domain.MailDomainStatusPending
	mailDomain.LastError = ""
	mailDomain.LastErrorCode = ""
	if wasVerified {
		mailDomain.LastError = "required DNS records or ownership token drifted out of compliance"
		mailDomain.LastErrorCode = DomainErrorDNSDrift
	} else if eval.ProviderPropagating {
		mailDomain.LastError = "DNS records detected; waiting for Amazon SES to finish verification"
		mailDomain.LastErrorCode = DomainErrorProviderPropagating
	}
	return s.persistExternalDNSPending(ctx, mailDomain, wasVerified)
}

// persistExternalDNSPending writes a pending check result. When the domain was not verified at the
// start of the check, it uses UpdatePendingDomain so a stale poll cannot overwrite a concurrent
// verification; if another caller verified the row in the meantime, the fresh row is returned.
func (s *service) persistExternalDNSPending(ctx context.Context, mailDomain *domain.MailDomain, wasVerified bool) (*domain.MailDomain, error) {
	if wasVerified {
		if err := s.domains.UpdateDomain(ctx, mailDomain); err != nil {
			return nil, err
		}
		return mailDomain, nil
	}
	updated, err := s.domains.UpdatePendingDomain(ctx, mailDomain)
	if err != nil {
		return nil, err
	}
	if !updated {
		return s.domains.FindDomain(ctx, mailDomain.OrganizationID, mailDomain.ID)
	}
	return mailDomain, nil
}

func (s *service) ensureSESIdentity(ctx context.Context, domainName string) (mailtransport.SESDomainIdentity, error) {
	identity, err := s.sesIdentity.GetDomainIdentity(ctx, domainName)
	if err == nil {
		if !strings.EqualFold(identity.MailFromDomain, sesMailFromDomain(domainName)) {
			if setErr := s.sesIdentity.SetMailFrom(ctx, domainName, sesMailFromDomain(domainName)); setErr != nil {
				return mailtransport.SESDomainIdentity{}, setErr
			}
		}
		return identity, nil
	}
	if !errors.Is(err, mailtransport.ErrSESIdentityNotFound) {
		return mailtransport.SESDomainIdentity{}, err
	}
	return s.provisionSESIdentity(ctx, domainName)
}

func (s *service) storeExternalDNSFailure(
	ctx context.Context,
	mailDomain *domain.MailDomain,
	now time.Time,
	failure error,
	driftAudit bool,
	wasVerified bool,
) (*domain.MailDomain, error) {
	mailDomain.CheckedAt = &now
	if driftAudit && wasVerified {
		// Transient resolver/SES failures during background drift audit must not regress a verified domain.
		slog.WarnContext(ctx, "own-DNS drift audit skipped due to transient error",
			slog.String("domain", mailDomain.Name), slog.String("error", failure.Error()))
		if err := s.domains.UpdateDomain(ctx, mailDomain); err != nil {
			return nil, err
		}
		return mailDomain, nil
	}
	mailDomain.Status = domain.MailDomainStatusPending
	mailDomain.LastError = failure.Error()
	mailDomain.LastErrorCode = domainSetupErrorCode(failure)
	return s.persistExternalDNSPending(ctx, mailDomain, wasVerified)
}

// enableExternalDNSReceiving upgrades a send_only external_dns_ses domain to send_receive without
// calling Cloudflare: it adds the SES inbound MX requirement and re-checks DNS immediately.
func (s *service) enableExternalDNSReceiving(ctx context.Context, mailDomain *domain.MailDomain) (*domain.MailDomain, error) {
	if err := s.requireSESOwnDNS(); err != nil {
		return nil, err
	}
	if receives(mailDomain) {
		return s.present(ctx, mailDomain)
	}
	if err := s.domains.SetDomainCapability(ctx, mailDomain.OrganizationID, mailDomain.ID, domain.MailDomainSendReceive); err != nil {
		return nil, err
	}
	mailDomain.Capability = domain.MailDomainSendReceive
	checked, err := s.checkExternalDNS(ctx, mailDomain, false)
	if err != nil {
		return nil, err
	}
	return s.present(ctx, checked)
}

// deleteMailDomain deletes a domain row and, for external_dns_ses domains, cleans up the AWS SES
// identity when no other verified domain uses it.
func (s *service) deleteMailDomain(ctx context.Context, organizationID, id uint) error {
	if err := s.requireDomains(); err != nil {
		return err
	}
	var externalName string
	if s.sesOwnDNSEnabled() {
		existing, err := s.domains.FindDomain(ctx, organizationID, id)
		if err != nil {
			return err
		}
		if existing.DNSMode == domain.MailDomainDNSModeExternalDNSSES &&
			(existing.VerifiedAt != nil || len(existing.SESDKIMTokens) > 0) {
			externalName = existing.Name
		}
	}
	if err := s.domains.DeleteDomain(ctx, organizationID, id); err != nil {
		return err
	}
	if externalName != "" {
		s.cleanupSESIdentityIfUnused(ctx, externalName)
	}
	return nil
}

// cleanupSESIdentityIfUnused calls DeleteDomainIdentity when no other owned or SES-provisioned
// domain row remains for domainName, preventing stale Easy DKIM CNAMEs from authenticating a
// future tenant while protecting another organization's active pending onboarding.
func (s *service) cleanupSESIdentityIfUnused(ctx context.Context, domainName string) {
	if s.sesIdentity == nil {
		return
	}
	cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), sesCleanupTimeout)
	defer cancel()
	remaining, err := s.domains.ListDomainsByName(cleanupCtx, domainName)
	if err != nil {
		slog.WarnContext(cleanupCtx, "could not check remaining domains before SES identity cleanup",
			slog.String("domain", domainName), slog.String("error", err.Error()))
		return
	}
	for _, row := range remaining {
		if row.Status == domain.MailDomainStatusVerified ||
			row.VerifiedAt != nil ||
			(row.DNSMode == domain.MailDomainDNSModeExternalDNSSES && len(row.SESDKIMTokens) > 0) {
			return
		}
	}
	if err := s.sesIdentity.DeleteDomainIdentity(cleanupCtx, domainName); err != nil &&
		!errors.Is(err, mailtransport.ErrSESIdentityNotFound) &&
		!errors.Is(err, mailtransport.ErrNotConfigured) {
		slog.WarnContext(cleanupCtx, "SES domain identity was not removed",
			slog.String("domain", domainName), slog.String("error", err.Error()))
	}
}

// enrichExternalDNSPreview fills the preview's CNAME conflict, detected DNS provider and existing SPF
// whenever public DNS can be asked, and recognizes the SES inbound MX host only when
// SESOwnDNSEnabled is true.
func (s *service) enrichExternalDNSPreview(ctx context.Context, preview *MailDomainPreview) {
	if s.publicDNS == nil {
		return
	}
	// Recompute SuggestedCapability treating our SES inbound MX as Zmail-managed too.
	sesMX := sesInboundMXHost(s.settings.SESRegion)
	if s.settings.SESOwnDNSEnabled && len(preview.ExistingMX) > 0 {
		suggested := domain.MailDomainSendReceive
		for _, host := range preview.ExistingMX {
			if !strings.HasSuffix(host, routingMXSuffix) && (sesMX == "" || !strings.EqualFold(host, sesMX)) {
				suggested = domain.MailDomainSendOnly
				break
			}
		}
		preview.SuggestedCapability = suggested
	}

	var (
		hasCNAME    bool
		provider    string
		existingSPF string
	)
	var group sync.WaitGroup
	group.Go(func() {
		lookupCtx, cancel := context.WithTimeout(ctx, publicLookupTimeout)
		defer cancel()
		if cname, err := s.publicDNS.LookupCNAME(lookupCtx, preview.Name); err == nil {
			cname = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(cname)), ".")
			if cname != "" && cname != preview.Name {
				hasCNAME = true
			}
		}
	})
	group.Go(func() {
		lookupCtx, cancel := context.WithTimeout(ctx, publicLookupTimeout)
		defer cancel()
		if nsRecords, err := s.publicDNS.LookupNS(lookupCtx, preview.Apex); err == nil {
			hosts := make([]string, 0, len(nsRecords))
			for _, rec := range nsRecords {
				hosts = append(hosts, rec.Host)
			}
			provider = detectDNSProvider(hosts)
		}
	})
	group.Go(func() {
		lookupCtx, cancel := context.WithTimeout(ctx, publicLookupTimeout)
		defer cancel()
		if txtRecords, err := s.publicDNS.LookupTXT(lookupCtx, preview.Name); err == nil {
			for _, raw := range txtRecords {
				norm := normalizeRecordContent("TXT", raw)
				if recordTag(norm) == "v=spf1" {
					existingSPF = norm
					break
				}
			}
		}
	})
	group.Wait()
	preview.HasCNAMEConflict = hasCNAME
	preview.DetectedDNSProvider = provider
	preview.ExistingSPF = existingSPF
}

// checkExternalDNSDomains polls pending external_dns_ses domains (expiring unverified claims older
// than 14 days and cleaning up their SES identity) and runs daily drift audits on verified ones.
func (s *service) checkExternalDNSDomains(ctx context.Context, limit int) int {
	if !s.sesOwnDNSEnabled() || limit <= 0 {
		return 0
	}
	checked := 0
	pending, err := s.domains.ListPendingExternalDNSDomains(ctx, limit)
	if err != nil {
		slog.WarnContext(ctx, "pending own-DNS mail domains were not listed", slog.String("error", err.Error()))
	} else {
		for _, mailDomain := range pending {
			checked++
			updated, checkErr := s.checkExternalDNS(ctx, mailDomain, false)
			if checkErr != nil {
				if errors.Is(checkErr, ErrMailDomainTaken) && mailDomain.VerifiedAt == nil {
					deleted, delErr := s.domains.DeletePendingExternalDNSDomain(ctx, mailDomain.OrganizationID, mailDomain.ID)
					if delErr != nil {
						slog.WarnContext(ctx, "superseded own-DNS mail domain was not removed",
							slog.String("domain", mailDomain.Name), slog.String("error", delErr.Error()))
					} else if deleted && len(mailDomain.SESDKIMTokens) > 0 {
						s.cleanupSESIdentityIfUnused(ctx, mailDomain.Name)
					}
					continue
				}
				now := s.now().UTC()
				mailDomain.CheckedAt = &now
				if _, updateErr := s.domains.UpdatePendingDomain(ctx, mailDomain); updateErr != nil {
					slog.WarnContext(ctx, "pending own-DNS check time was not saved", slog.String("domain", mailDomain.Name))
				}
				slog.WarnContext(ctx, "pending own-DNS mail domain check failed",
					slog.String("domain", mailDomain.Name), slog.String("error", checkErr.Error()))
				continue
			}
			if mailDomain.VerifiedAt == nil &&
				updated.Status == domain.MailDomainStatusPending &&
				updated.VerifiedAt == nil &&
				s.now().UTC().Sub(mailDomain.CreatedAt) > pendingExternalDNSDomainLifetime {
				deleted, delErr := s.domains.DeletePendingExternalDNSDomain(ctx, mailDomain.OrganizationID, mailDomain.ID)
				if delErr != nil {
					slog.WarnContext(ctx, "expired own-DNS mail domain was not removed",
						slog.String("domain", mailDomain.Name), slog.String("error", delErr.Error()))
					continue
				}
				if !deleted {
					// A concurrent check verified or removed the domain before expiry ran.
					continue
				}
				if len(mailDomain.SESDKIMTokens) > 0 {
					s.cleanupSESIdentityIfUnused(ctx, mailDomain.Name)
				}
				slog.InfoContext(ctx, "pending own-DNS mail domain expired", slog.String("domain", mailDomain.Name))
			}
		}
	}

	auditCutoff := s.now().UTC().Add(-verifiedExternalDNSAuditInterval)
	verifiedDue, err := s.domains.ListVerifiedExternalDNSDomainsForAudit(ctx, auditCutoff, limit)
	if err != nil {
		slog.WarnContext(ctx, "verified own-DNS mail domains for drift audit were not listed", slog.String("error", err.Error()))
	} else {
		for _, mailDomain := range verifiedDue {
			checked++
			if _, checkErr := s.checkExternalDNS(ctx, mailDomain, true); checkErr != nil {
				slog.WarnContext(ctx, "verified own-DNS mail domain drift audit failed",
					slog.String("domain", mailDomain.Name), slog.String("error", checkErr.Error()))
			}
		}
	}
	return checked
}
