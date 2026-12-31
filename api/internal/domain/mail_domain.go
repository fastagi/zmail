package domain

import (
	"context"
	"time"
)

// MaxMailDomainsPerOrganization bounds how many domains one organization connects.
const MaxMailDomainsPerOrganization = 10

// MaxPendingExternalDNSDomainsPerOrganization bounds unverified own-DNS claims per organization.
const MaxPendingExternalDNSDomainsPerOrganization = 3

// MailDomainDNSMode names how authoritative DNS and email transport are wired for a domain.
type MailDomainDNSMode string

const (
	MailDomainDNSModeCloudflareOperator MailDomainDNSMode = "cloudflare_operator"
	MailDomainDNSModeCloudflareManaged  MailDomainDNSMode = "cloudflare_managed"
	MailDomainDNSModeCloudflareBYO      MailDomainDNSMode = "cloudflare_byo"
	MailDomainDNSModeExternalDNSSES     MailDomainDNSMode = "external_dns_ses"
)

// MailDomainInboundTransition tracks whether a domain temporarily accepts inbound mail on both
// Cloudflare and Amazon SES during a DNS cutover.
type MailDomainInboundTransition string

const (
	MailDomainInboundTransitionNone MailDomainInboundTransition = "none"
	MailDomainInboundTransitionDual MailDomainInboundTransition = "dual"
)

// MailDomainStatus tells whether every record a connected domain needs is in place.
type MailDomainStatus string

const (
	MailDomainStatusPending  MailDomainStatus = "pending"
	MailDomainStatusVerified MailDomainStatus = "verified"
)

// MailDomainCapability tells whether a connected domain receives mail through Zmail or only sends.
type MailDomainCapability string

const (
	MailDomainSendReceive MailDomainCapability = "send_receive"
	// MailDomainSendOnly leaves the domain's MX with another mail service.
	MailDomainSendOnly MailDomainCapability = "send_only"
)

// MailDomainRecordPurpose names what a required record is for.
type MailDomainRecordPurpose string

const (
	MailDomainRecordPurposeVerification MailDomainRecordPurpose = "verification"
	MailDomainRecordReceiving           MailDomainRecordPurpose = "receiving"
	MailDomainRecordSending             MailDomainRecordPurpose = "sending"
	MailDomainRecordDMARC               MailDomainRecordPurpose = "dmarc"
)

// MailDomainRecordStatus is what the last check found for one required record.
type MailDomainRecordStatus string

const (
	MailDomainRecordOK      MailDomainRecordStatus = "ok"
	MailDomainRecordMissing MailDomainRecordStatus = "missing"
	// MailDomainRecordConflict means another record of the same kind holds the name, such as an
	// SPF record or MX of a different mail service. Zmail never replaces it.
	MailDomainRecordConflict MailDomainRecordStatus = "conflict"
)

// MailDomainRecord is one DNS record a connected domain needs, with what the last check found.
type MailDomainRecord struct {
	Purpose      MailDomainRecordPurpose `json:"purpose"`
	Type         string                  `json:"type"`
	Name         string                  `json:"name"`
	RelativeName string                  `json:"relative_name,omitempty"`
	Content      string                  `json:"content"`
	Priority     int                     `json:"priority,omitempty"`
	Status       MailDomainRecordStatus  `json:"status"`
	// Found is the conflicting value, when Status is conflict.
	Found string `json:"found,omitempty"`
}

// MailDomain is a domain an organization connected, on which it may create mailboxes once
// every required record is in place.
type MailDomain struct {
	CloudflareConnectionID *string
	// SESConnectionID names the organization's own Amazon SES connection that sends this domain's
	// outbound mail; nil sends through the instance providers. Setups and checks never write it.
	SESConnectionID *string
	ID              uint
	OrganizationID  uint
	Name            string
	ZoneID          string
	ZoneName        string
	// MailZoneID is the managed zone the domain lives in; nil for a zone the operator manages.
	MailZoneID        *uint
	DNSMode           MailDomainDNSMode
	InboundTransition MailDomainInboundTransition
	// VerificationToken is the per-organization ownership token expected at _zmail-verify.<name>.
	VerificationToken string `json:"-"`
	// SESDKIMTokens holds the Easy DKIM selector tokens issued by Amazon SES for external_dns_ses.
	SESDKIMTokens []string
	// SESRegion names the AWS SES region bound to an external_dns_ses domain.
	SESRegion  string
	Capability MailDomainCapability
	// Zone is the managed zone MailZoneID names, filled on reads; it is not stored.
	Zone *MailZone
	// SendingTag identifies the domain's Email Sending configuration at the provider.
	SendingTag string
	Status     MailDomainStatus
	Records    []MailDomainRecord
	// LastError is the provider's explanation of the last failed setup or check.
	LastError string
	// LastErrorCode classifies LastError for clients (domain.permission_denied and so on); empty
	// when the last setup or check had no failure.
	LastErrorCode string
	// SettingUp is true while a setup runs in the background; it is not stored.
	SettingUp bool
	// ZoneCheckLimited is true when the provider refused this check's request to look for the
	// zone's name servers now because one ran too recently; it is not stored.
	ZoneCheckLimited bool
	// MarkedDefault is true on the one domain an owner or admin chose as the organization's default.
	MarkedDefault bool
	// Default is true on the domain new mailboxes use unless another is picked: the chosen one while
	// it is verified, else the oldest verified domain. It is filled on reads; it is not stored.
	Default bool
	// MailboxCount is how many live mailboxes have an address on the domain, filled on reads; it is
	// not stored.
	MailboxCount int
	CheckedAt    *time.Time
	VerifiedAt   *time.Time
	CreatedBy    uint
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

// MailDomainRepository defines persistence for connected domains.
type MailDomainRepository interface {
	// CreateDomain stores a domain unless the organization already has limit domains or the
	// name is taken anywhere on the instance.
	CreateDomain(ctx context.Context, domain *MailDomain, limit int) error
	ListDomains(ctx context.Context, organizationID uint) ([]*MailDomain, error)
	FindDomain(ctx context.Context, organizationID, id uint) (*MailDomain, error)
	FindDomainByName(ctx context.Context, name string) (*MailDomain, error)
	// ListDomainsByName returns all rows matching name across organizations, verified first.
	ListDomainsByName(ctx context.Context, name string) ([]*MailDomain, error)
	// ListVerifiedDomainsByApex returns all verified domains equal to apex or nested under it.
	ListVerifiedDomainsByApex(ctx context.Context, apex string) ([]*MailDomain, error)
	// HasCrossOrgHierarchyConflict reports whether another organization owns (verified or
	// previously verified) a domain equal to, an ancestor of, or a descendant of name.
	HasCrossOrgHierarchyConflict(ctx context.Context, organizationID uint, name string) (bool, error)
	// ListPendingExternalDNSDomains returns pending own-DNS domains ordered least recently checked first.
	ListPendingExternalDNSDomains(ctx context.Context, limit int) ([]*MailDomain, error)
	// ListVerifiedExternalDNSDomainsForAudit returns verified own-DNS domains due for a DNS drift check.
	ListVerifiedExternalDNSDomainsForAudit(ctx context.Context, checkedBefore time.Time, limit int) ([]*MailDomain, error)
	// UpdateDomain stores the result of a setup or check. It never writes the capability or the
	// managed zone, and never clears an existing verified_at timestamp.
	UpdateDomain(ctx context.Context, domain *MailDomain) error
	// UpdatePendingDomain stores a check result only while the row is still pending, preventing a
	// stale poll from overwriting a concurrent verification. Returns false when no pending row matched.
	UpdatePendingDomain(ctx context.Context, domain *MailDomain) (bool, error)
	// VerifyDomain atomically marks a domain verified under the verified-only unique index and
	// removes competing pending claims held by other organizations on the same domain or hierarchy.
	VerifyDomain(ctx context.Context, domain *MailDomain) error
	SetDomainCapability(ctx context.Context, organizationID, id uint, capability MailDomainCapability) error
	// SetDefaultDomain makes the verified domain the organization's chosen default and clears the
	// mark on every other domain of the organization.
	SetDefaultDomain(ctx context.Context, organizationID, id uint) error
	// CountMailboxesByDomain counts the organization's live mailboxes per lowercase address domain.
	CountMailboxesByDomain(ctx context.Context, organizationID uint) (map[string]int, error)
	// DeleteDomain removes a domain that no live mailbox uses.
	DeleteDomain(ctx context.Context, organizationID, id uint) error
	// DeletePendingExternalDNSDomain atomically removes an external_dns_ses domain only while it
	// is still pending and has never been verified, returning false when already verified or gone.
	DeletePendingExternalDNSDomain(ctx context.Context, organizationID, id uint) (bool, error)
	SetMailboxRoutingRule(ctx context.Context, mailboxID uint, ruleID string) error
	// ListMailboxesWithoutRoutingRule returns the organization's live mailboxes on the domain
	// that have no routing rule, such as those created while the domain only sent.
	ListMailboxesWithoutRoutingRule(ctx context.Context, organizationID uint, domainName string) ([]*Mailbox, error)
}
