package mailbox

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
	auditstarter "github.com/fastagi/zmail/api/internal/modules/audit"
)

const (
	// sesConnectionChecksPerMinute bounds the requests of one organization that call Amazon SES.
	sesConnectionChecksPerMinute = 10
	ruleSESConnectionCheck       = "mail_ses_connection_check"
	// sesConnectionUnavailableCode is the outbound failure code of a send from a bound domain whose
	// connection can no longer be used. No provider was called.
	sesConnectionUnavailableCode = "ses_connection.unavailable"
	sesConnectionAuditResource   = "mail_ses_connections"
)

var (
	sesAccessKeyIDPattern     = regexp.MustCompile(`^AKIA[A-Z0-9]{16}$`)
	sesSecretAccessKeyPattern = regexp.MustCompile(`^[A-Za-z0-9/+=]{40}$`)
	sesConnectionRegion       = regexp.MustCompile(`^[a-z]{2}-[a-z]+-[0-9]+$`)
	sesConfigurationSetName   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
)

// SESConnection is an organization's own Amazon SES account. The credentials are stored only as
// ciphertexts; AccessKeyLast4 is kept in plaintext so the key can be shown masked.
type SESConnection struct {
	ID                string
	OrganizationID    uint
	Region            string
	AccessKeyCipher   string
	AccessKeyLast4    string
	SecretCipher      string
	ConfigurationSet  string
	SendingEnabled    bool
	ProductionAccess  bool
	EnforcementStatus string
	Max24HourSend     float64
	MaxSendRate       float64
	VerifiedAt        time.Time
	CreatedBy         uint
	CreatedAt         time.Time
	UpdatedAt         time.Time
}

// MaskedAccessKeyID shows the key's fixed prefix and last four characters only.
func (c *SESConnection) MaskedAccessKeyID() string {
	return "AKIA" + strings.Repeat("*", 12) + c.AccessKeyLast4
}

// SESConnectionInput is what an owner or admin submits to connect or rotate the connection.
type SESConnectionInput struct {
	AccessKeyID      string
	SecretAccessKey  string
	Region           string
	ConfigurationSet string
}

// SESBoundDomain is a domain whose outbound mail the connection sends.
type SESBoundDomain struct {
	ID   uint
	Name string
}

// SESConnectionService manages an organization's own Amazon SES connection and its domains.
type SESConnectionService interface {
	GetSESConnection(ctx context.Context, organizationID uint) (*SESConnection, error)
	ConnectSESConnection(ctx context.Context, organizationID, actorID uint, input SESConnectionInput) (*SESConnection, error)
	CheckSESConnection(ctx context.Context, organizationID uint) (*SESConnection, error)
	DisconnectSESConnection(ctx context.Context, organizationID uint) error
	BindDomainSESConnection(ctx context.Context, organizationID, domainID uint) (*domain.MailDomain, error)
	UnbindDomainSESConnection(ctx context.Context, organizationID, domainID uint) error
}

type sesConnectionStore interface {
	findSESConnection(ctx context.Context, organizationID uint) (*SESConnection, error)
	saveSESConnection(ctx context.Context, connection *SESConnection) error
	deleteSESConnection(ctx context.Context, organizationID uint, id string) error
	listSESBoundDomains(ctx context.Context, organizationID uint, id string) ([]SESBoundDomain, error)
	setDomainSESConnection(ctx context.Context, organizationID, domainID uint, id *string) error
}

// sesConnectionPO is the persistence object of mail_ses_connections.
type sesConnectionPO struct {
	ID                string `gorm:"type:uuid;primaryKey"`
	OrganizationID    uint
	Region            string
	AccessKeyCipher   string
	AccessKeyLast4    string `gorm:"column:access_key_last4"`
	SecretCipher      string
	ConfigurationSet  string
	SendingEnabled    bool
	ProductionAccess  bool
	EnforcementStatus string
	Max24HourSend     float64 `gorm:"column:max_24_hour_send"`
	MaxSendRate       float64
	VerifiedAt        time.Time
	CreatedBy         uint
	CreatedAt         time.Time
	UpdatedAt         time.Time
}

func (sesConnectionPO) TableName() string { return "mail_ses_connections" }

func (po *sesConnectionPO) toDomain() *SESConnection {
	c := SESConnection(*po)
	return &c
}

func (r *repository) findSESConnection(ctx context.Context, organizationID uint) (*SESConnection, error) {
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	var rows []sesConnectionPO
	if err := r.conn(ctx).Where("organization_id = ?", organizationID).Limit(1).Find(&rows).Error; err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, nil
	}
	return rows[0].toDomain(), nil
}

// saveSESConnection inserts the organization's connection or replaces its credentials and
// snapshot in place, keeping the stored ID so domain bindings survive a rotation.
func (r *repository) saveSESConnection(ctx context.Context, connection *SESConnection) error {
	if r.db == nil {
		return domain.ErrServiceUnavailable
	}
	row := sesConnectionPO(*connection)
	err := r.conn(ctx).Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "organization_id"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"region", "access_key_cipher", "access_key_last4", "secret_cipher", "configuration_set",
			"sending_enabled", "production_access", "enforcement_status", "max_24_hour_send",
			"max_send_rate", "verified_at", "updated_at",
		}),
	}).Create(&row).Error
	if err != nil {
		return err
	}
	stored, err := r.findSESConnection(ctx, connection.OrganizationID)
	if err != nil {
		return err
	}
	if stored == nil {
		return ErrMailSESConnectionNotFound
	}
	*connection = *stored
	return nil
}

func (r *repository) deleteSESConnection(ctx context.Context, organizationID uint, id string) error {
	if r.db == nil {
		return domain.ErrServiceUnavailable
	}
	return r.conn(ctx).Transaction(func(tx *gorm.DB) error {
		var bound int64
		if err := tx.Table("mail_domains").Where("organization_id = ? AND ses_connection_id = ?", organizationID, id).
			Count(&bound).Error; err != nil {
			return err
		}
		if bound > 0 {
			return ErrMailSESConnectionInUse
		}
		res := tx.Where("organization_id = ? AND id = ?", organizationID, id).Delete(&sesConnectionPO{})
		if isForeignKeyViolation(res.Error) {
			return ErrMailSESConnectionInUse
		}
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrMailSESConnectionNotFound
		}
		return nil
	})
}

// fastbuild:bounded-list max=10 reason=an organization connects at most domain.MaxMailDomainsPerOrganization domains
func (r *repository) listSESBoundDomains(ctx context.Context, organizationID uint, id string) ([]SESBoundDomain, error) {
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	var rows []SESBoundDomain
	err := r.conn(ctx).Table("mail_domains").Select("id, name").
		Where("organization_id = ? AND ses_connection_id = ?", organizationID, id).
		Order("name asc").Limit(domain.MaxMailDomainsPerOrganization).Scan(&rows).Error
	return rows, err
}

func (r *repository) setDomainSESConnection(ctx context.Context, organizationID, domainID uint, id *string) error {
	if r.db == nil {
		return domain.ErrServiceUnavailable
	}
	res := r.conn(ctx).Table("mail_domains").Where("id = ? AND organization_id = ?", domainID, organizationID).
		Updates(map[string]any{"ses_connection_id": id, "updated_at": time.Now()})
	if isForeignKeyViolation(res.Error) {
		return ErrMailSESConnectionNotFound
	}
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return ErrMailDomainNotFound
	}
	return nil
}

// sesConnectionDeps holds what the organization SES connection needs beyond the shared service.
type sesConnectionDeps struct {
	// sesConnectionLimits bounds the organization SES connection requests that call Amazon SES.
	sesConnectionLimits ratelimit.Store
	// newSESProbe and newOrganizationSES build clients for an organization's own SES account;
	// nil takes the mailtransport defaults, tests replace them.
	newSESProbe        func(mailtransport.SESConnectionCredentials) mailtransport.SESConnectionProbe
	newOrganizationSES func(config.MailboxConfig) mailtransport.Transport
}

func newSESConnectionLimit(stores *ratelimit.Stores) ratelimit.Store {
	if stores == nil {
		stores = ratelimit.NewMemoryStores()
	}
	return stores.New(ratelimit.Rule{Name: ruleSESConnectionCheck, Max: sesConnectionChecksPerMinute, Window: time.Minute})
}

// sesConnections returns the connection store when the instance lets organizations bring their own
// domains in either mode: Cloudflare zones (MAILBOX_CUSTOM_DOMAINS_ENABLED) or their own DNS
// verified through SES (MAILBOX_SES_OWN_DNS_ENABLED). An SES-only instance needs no Cloudflare.
func (s *service) sesConnections() (sesConnectionStore, error) {
	store, ok := s.repo.(sesConnectionStore)
	if !ok || s.encryptor == nil || !s.CustomDomainsEnabled() || s.domains == nil {
		return nil, ErrMailDomainsDisabled
	}
	return store, nil
}

func (s *service) takeSESConnectionCheck(ctx context.Context, organizationID uint) error {
	if s.sesConnectionLimits == nil {
		return nil
	}
	allowed, _, resetAt := s.sesConnectionLimits.Take(ctx, "organization:"+strconv.FormatUint(uint64(organizationID), 10))
	if allowed {
		return nil
	}
	return &RetryAfterError{Err: ErrMailSESConnectionRateLimited, RetryAfter: time.Until(resetAt)}
}

func (s *service) sesProbeFor(region, accessKeyID, secret string) mailtransport.SESConnectionProbe {
	creds := mailtransport.SESConnectionCredentials{
		Region: region, AccessKeyID: accessKeyID, SecretAccessKey: secret, Timeout: config.DefaultMailboxRequestTimeout,
	}
	if s.newSESProbe != nil {
		return s.newSESProbe(creds)
	}
	return mailtransport.NewSESConnectionProbe(creds)
}

// sesProbeError maps an SES read failure to the connection's public errors.
func sesProbeError(err error, notFound error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, mailtransport.ErrSESResourceNotFound):
		return notFound
	case mailtransport.IsSESCredentialRejection(err):
		return ErrMailSESCredentialsRejected
	default:
		return fmt.Errorf("%w: %w", ErrMailSESProviderFailed, err)
	}
}

// sesConnectionFieldError names the connection input field that failed validation.
type sesConnectionFieldError struct{ Field string }

func (e *sesConnectionFieldError) Error() string { return "the " + e.Field + " field is invalid" }
func (e *sesConnectionFieldError) Unwrap() error { return ErrMailSESConnectionInvalid }

func normalizeSESConnectionInput(input SESConnectionInput) (SESConnectionInput, error) {
	input.AccessKeyID = strings.TrimSpace(input.AccessKeyID)
	input.SecretAccessKey = strings.TrimSpace(input.SecretAccessKey)
	input.Region = strings.ToLower(strings.TrimSpace(input.Region))
	input.ConfigurationSet = strings.TrimSpace(input.ConfigurationSet)
	fields := map[string]bool{
		"access_key_id":     sesAccessKeyIDPattern.MatchString(input.AccessKeyID),
		"secret_access_key": sesSecretAccessKeyPattern.MatchString(input.SecretAccessKey),
		"region": sesConnectionRegion.MatchString(input.Region) &&
			!strings.HasPrefix(input.Region, "cn-") && !strings.HasPrefix(input.Region, "us-gov-"),
		"configuration_set": input.ConfigurationSet == "" || sesConfigurationSetName.MatchString(input.ConfigurationSet),
	}
	for _, field := range []string{"access_key_id", "secret_access_key", "region", "configuration_set"} {
		if !fields[field] {
			return input, &sesConnectionFieldError{Field: field}
		}
	}
	return input, nil
}

func (s *service) GetSESConnection(ctx context.Context, organizationID uint) (*SESConnection, error) {
	store, err := s.sesConnections()
	if err != nil {
		return nil, err
	}
	return store.findSESConnection(ctx, organizationID)
}

// ConnectSESConnection verifies the submitted credentials with Amazon SES and stores them
// encrypted. Rotating keeps the connection ID; it re-checks every bound domain's identity with
// the replacement credentials and refuses a region change while domains are bound, so a working
// connection is never replaced by one that cannot send for its domains.
func (s *service) ConnectSESConnection(ctx context.Context, organizationID, actorID uint, input SESConnectionInput) (*SESConnection, error) {
	store, err := s.sesConnections()
	if err != nil {
		return nil, err
	}
	input, err = normalizeSESConnectionInput(input)
	if err != nil {
		return nil, err
	}
	if err = s.takeSESConnectionCheck(ctx, organizationID); err != nil {
		return nil, err
	}
	current, err := store.findSESConnection(ctx, organizationID)
	if err != nil {
		return nil, err
	}
	var bound []SESBoundDomain
	if current != nil {
		if bound, err = store.listSESBoundDomains(ctx, organizationID, current.ID); err != nil {
			return nil, err
		}
		if len(bound) > 0 && current.Region != input.Region {
			return nil, ErrMailSESConnectionInUse
		}
	}
	probe := s.sesProbeFor(input.Region, input.AccessKeyID, input.SecretAccessKey)
	account, err := probe.GetAccount(ctx)
	if err != nil {
		return nil, sesProbeError(err, ErrMailSESCredentialsRejected)
	}
	if input.ConfigurationSet != "" {
		if err = sesProbeError(probe.GetConfigurationSet(ctx, input.ConfigurationSet), ErrMailSESConfigurationSetNotFound); err != nil {
			return nil, err
		}
	}
	for _, d := range bound {
		if err = verifySESIdentity(ctx, probe, d.Name); err != nil {
			return nil, err
		}
	}
	now := s.now().UTC()
	row := &SESConnection{
		ID: uuid.NewString(), OrganizationID: organizationID, Region: input.Region,
		AccessKeyLast4: input.AccessKeyID[len(input.AccessKeyID)-4:], ConfigurationSet: input.ConfigurationSet,
		CreatedBy: actorID, CreatedAt: now,
	}
	applySESAccount(row, account, now)
	if row.AccessKeyCipher, err = s.encryptor.EncryptString(input.AccessKeyID); err != nil {
		return nil, err
	}
	if row.SecretCipher, err = s.encryptor.EncryptString(input.SecretAccessKey); err != nil {
		return nil, err
	}
	if current != nil {
		row.ID, row.CreatedBy, row.CreatedAt = current.ID, current.CreatedBy, current.CreatedAt
	}
	if err = store.saveSESConnection(ctx, row); err != nil {
		return nil, err
	}
	action := "connect"
	if current != nil {
		action = "rotate"
	}
	s.auditSESConnection(ctx, action, row.ID, current, row, "")
	return row, nil
}

func verifySESIdentity(ctx context.Context, probe mailtransport.SESConnectionProbe, name string) error {
	identity, err := probe.GetEmailIdentity(ctx, name)
	if err != nil {
		return sesProbeError(err, ErrMailSESIdentityNotVerified)
	}
	if !identity.VerifiedForSending {
		return ErrMailSESIdentityNotVerified
	}
	return nil
}

func applySESAccount(row *SESConnection, account mailtransport.SESAccountDetails, now time.Time) {
	row.SendingEnabled = account.SendingEnabled
	row.ProductionAccess = account.ProductionAccessEnabled
	row.EnforcementStatus = account.EnforcementStatus
	row.Max24HourSend = account.Max24HourSend
	row.MaxSendRate = account.MaxSendRate
	row.VerifiedAt = now
	row.UpdatedAt = now
}

// decryptSESConnection returns the stored key ID and secret.
func (s *service) decryptSESConnection(row *SESConnection) (string, string, error) {
	if s.encryptor == nil {
		return "", "", ErrMailDomainsDisabled
	}
	keyID, err := s.encryptor.DecryptString(row.AccessKeyCipher)
	if err != nil {
		return "", "", err
	}
	secret, err := s.encryptor.DecryptString(row.SecretCipher)
	return keyID, secret, err
}

// CheckSESConnection reads the account again with the stored credentials and keeps the result.
func (s *service) CheckSESConnection(ctx context.Context, organizationID uint) (*SESConnection, error) {
	store, err := s.sesConnections()
	if err != nil {
		return nil, err
	}
	row, err := store.findSESConnection(ctx, organizationID)
	if err != nil {
		return nil, err
	}
	if row == nil {
		return nil, ErrMailSESConnectionNotFound
	}
	if err = s.takeSESConnectionCheck(ctx, organizationID); err != nil {
		return nil, err
	}
	keyID, secret, err := s.decryptSESConnection(row)
	if err != nil {
		return nil, err
	}
	probe := s.sesProbeFor(row.Region, keyID, secret)
	account, err := probe.GetAccount(ctx)
	if err != nil {
		return nil, sesProbeError(err, ErrMailSESCredentialsRejected)
	}
	if row.ConfigurationSet != "" {
		if err = sesProbeError(probe.GetConfigurationSet(ctx, row.ConfigurationSet), ErrMailSESConfigurationSetNotFound); err != nil {
			return nil, err
		}
	}
	applySESAccount(row, account, s.now().UTC())
	if err = store.saveSESConnection(ctx, row); err != nil {
		return nil, err
	}
	s.auditSESConnection(ctx, "check", row.ID, nil, nil, "")
	return row, nil
}

// DisconnectSESConnection deletes the connection and its ciphertexts. A connection that still
// sends for a domain is refused; the owner unbinds those domains first.
func (s *service) DisconnectSESConnection(ctx context.Context, organizationID uint) error {
	store, err := s.sesConnections()
	if err != nil {
		return err
	}
	row, err := store.findSESConnection(ctx, organizationID)
	if err != nil {
		return err
	}
	if row == nil {
		return ErrMailSESConnectionNotFound
	}
	if err = store.deleteSESConnection(ctx, organizationID, row.ID); err != nil {
		return err
	}
	s.auditSESConnection(ctx, "disconnect", row.ID, row, nil, "")
	return nil
}

// BindDomainSESConnection sends the domain's outbound mail through the organization's connection
// once Amazon SES reports the domain's identity verified for sending in that account.
func (s *service) BindDomainSESConnection(ctx context.Context, organizationID, domainID uint) (*domain.MailDomain, error) {
	store, err := s.sesConnections()
	if err != nil {
		return nil, err
	}
	mailDomain, err := s.domains.FindDomain(ctx, organizationID, domainID)
	if err != nil {
		return nil, err
	}
	row, err := store.findSESConnection(ctx, organizationID)
	if err != nil {
		return nil, err
	}
	if row == nil {
		return nil, ErrMailSESConnectionNotFound
	}
	if err = s.takeSESConnectionCheck(ctx, organizationID); err != nil {
		return nil, err
	}
	keyID, secret, err := s.decryptSESConnection(row)
	if err != nil {
		return nil, err
	}
	if err = verifySESIdentity(ctx, s.sesProbeFor(row.Region, keyID, secret), mailDomain.Name); err != nil {
		return nil, err
	}
	if err = store.setDomainSESConnection(ctx, organizationID, domainID, &row.ID); err != nil {
		return nil, err
	}
	s.auditSESConnection(ctx, "bind_domain", row.ID, nil, nil, mailDomain.Name)
	return s.GetMailDomain(ctx, organizationID, domainID)
}

// UnbindDomainSESConnection returns the domain to the instance providers and the organization's
// outbound policy. It is idempotent.
func (s *service) UnbindDomainSESConnection(ctx context.Context, organizationID, domainID uint) error {
	store, err := s.sesConnections()
	if err != nil {
		return err
	}
	mailDomain, err := s.domains.FindDomain(ctx, organizationID, domainID)
	if err != nil {
		return err
	}
	if mailDomain.SESConnectionID == nil {
		return nil
	}
	if err = store.setDomainSESConnection(ctx, organizationID, domainID, nil); err != nil {
		return err
	}
	s.auditSESConnection(ctx, "unbind_domain", *mailDomain.SESConnectionID, nil, nil, mailDomain.Name)
	return nil
}

// auditSESConnection enriches the request's audit entry. Secrets and full key IDs never appear.
func (s *service) auditSESConnection(ctx context.Context, action, id string, before, after *SESConnection, domainName string) {
	if s.recordAudit == nil {
		return
	}
	changes := map[string]domain.AuditValueChange{}
	if before != nil || after != nil {
		var region, configurationSet, accessKey domain.AuditValueChange
		if before != nil {
			region.Before, configurationSet.Before, accessKey.Before = before.Region, before.ConfigurationSet, before.MaskedAccessKeyID()
		}
		if after != nil {
			region.After, configurationSet.After, accessKey.After = after.Region, after.ConfigurationSet, after.MaskedAccessKeyID()
		}
		changes["region"], changes["configuration_set"], changes["access_key_id"] = region, configurationSet, accessKey
	}
	var metadata map[string]any
	if domainName != "" {
		metadata = map[string]any{"domain": domainName}
	}
	s.recordAudit(ctx, auditstarter.Change{
		Action: action, Resource: sesConnectionAuditResource, TargetType: "mail_ses_connection", TargetID: id,
		Result: domain.AuditResultSuccess, Changes: changes, Metadata: metadata,
	})
}

// organizationSESTransport builds the transport of a domain bound to its organization's own SES
// connection. Any reason the connection cannot be used fails the send without calling a provider.
func (s *service) organizationSESTransport(ctx context.Context, d *domain.MailDomain) (mailtransport.Transport, error) {
	unavailable := &mailtransport.Error{Code: sesConnectionUnavailableCode, Permanent: true, Responded: true}
	store, ok := s.repo.(sesConnectionStore)
	if !ok || s.encryptor == nil {
		return nil, unavailable
	}
	row, err := store.findSESConnection(ctx, d.OrganizationID)
	if err != nil {
		return nil, err
	}
	if row == nil || row.ID != *d.SESConnectionID {
		return nil, unavailable
	}
	keyID, secret, err := s.decryptSESConnection(row)
	if err != nil {
		return nil, unavailable
	}
	cfg := config.MailboxConfig{
		SESRegion: row.Region, SESAccessKeyID: keyID, SESSecretAccessKey: secret,
		SESConfigurationSet: row.ConfigurationSet, RequestTimeout: config.DefaultMailboxRequestTimeout,
	}
	if s.newOrganizationSES != nil {
		return s.newOrganizationSES(cfg), nil
	}
	return mailtransport.NewSES(cfg), nil
}
