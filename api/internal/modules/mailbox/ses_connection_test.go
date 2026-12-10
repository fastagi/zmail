package mailbox

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/internal/capabilities/crypto"
	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	auditstarter "github.com/fastagi/zmail/api/internal/modules/audit"
)

const (
	testSESKeyID     = "AKIAABCDEFGHIJKLWXYZ"
	testSESSecret    = "abcdEFGHijklMNOPqrstUVWXyz0123456789/+=A"
	testSESKeyID2    = "AKIAZZZZZZZZZZZZ9876"
	testSESSecret2   = "ZYXWvutsRQPOnmlkJIHGfedcBA9876543210+/=B"
	testSESRegion    = "eu-west-1"
	testSESDomainOrg = 7
)

// sesStoreRepository keeps the SES connection in memory and bindings on the fake domains.
type sesStoreRepository struct {
	*fakeRepository
	domains    *fakeDomains
	connection *SESConnection
	saves      int
}

//nolint:unparam // This in-memory implementation must match the repository interface.
func (r *sesStoreRepository) findSESConnection(_ context.Context, org uint) (*SESConnection, error) {
	if r.connection == nil || r.connection.OrganizationID != org {
		return nil, nil
	}
	copied := *r.connection
	return &copied, nil
}

//nolint:unparam // This in-memory implementation must match the repository interface.
func (r *sesStoreRepository) saveSESConnection(_ context.Context, c *SESConnection) error {
	if r.connection != nil && r.connection.OrganizationID == c.OrganizationID {
		c.ID = r.connection.ID
	}
	copied := *c
	r.connection = &copied
	r.saves++
	return nil
}

func (r *sesStoreRepository) deleteSESConnection(ctx context.Context, org uint, id string) error {
	bound, _ := r.listSESBoundDomains(ctx, org, id)
	if len(bound) > 0 {
		return ErrMailSESConnectionInUse
	}
	if r.connection == nil || r.connection.ID != id || r.connection.OrganizationID != org {
		return ErrMailSESConnectionNotFound
	}
	r.connection = nil
	return nil
}

//nolint:unparam // This in-memory implementation must match the repository interface.
func (r *sesStoreRepository) listSESBoundDomains(_ context.Context, org uint, id string) ([]SESBoundDomain, error) {
	var bound []SESBoundDomain
	for _, d := range r.domains.domains {
		if d.OrganizationID == org && d.SESConnectionID != nil && *d.SESConnectionID == id {
			bound = append(bound, SESBoundDomain{ID: d.ID, Name: d.Name})
		}
	}
	return bound, nil
}

func (r *sesStoreRepository) setDomainSESConnection(_ context.Context, org, domainID uint, id *string) error {
	d, ok := r.domains.domains[domainID]
	if !ok || d.OrganizationID != org {
		return ErrMailDomainNotFound
	}
	if id != nil {
		copied := *id
		id = &copied
	}
	d.SESConnectionID = id
	return nil
}

// fakeSESProbe answers SES reads and records the credentials each probe was built with.
type fakeSESProbe struct {
	creds       []mailtransport.SESConnectionCredentials
	account     mailtransport.SESAccountDetails
	accountErr  error
	configErr   error
	identities  map[string]bool
	identityErr error
	calls       []string
}

func (p *fakeSESProbe) build(creds mailtransport.SESConnectionCredentials) mailtransport.SESConnectionProbe {
	p.creds = append(p.creds, creds)
	return p
}

func (p *fakeSESProbe) GetAccount(context.Context) (mailtransport.SESAccountDetails, error) {
	p.calls = append(p.calls, "account")
	return p.account, p.accountErr
}

func (p *fakeSESProbe) GetEmailIdentity(_ context.Context, name string) (mailtransport.SESSendingIdentity, error) {
	p.calls = append(p.calls, "identity:"+name)
	if p.identityErr != nil {
		return mailtransport.SESSendingIdentity{}, p.identityErr
	}
	verified, ok := p.identities[name]
	if !ok {
		return mailtransport.SESSendingIdentity{}, mailtransport.ErrSESResourceNotFound
	}
	return mailtransport.SESSendingIdentity{VerifiedForSending: verified}, nil
}

func (p *fakeSESProbe) GetConfigurationSet(_ context.Context, name string) error {
	p.calls = append(p.calls, "configuration_set:"+name)
	return p.configErr
}

type sesConnectionFixture struct {
	*domainFixture
	store  *sesStoreRepository
	probe  *fakeSESProbe
	audits []auditstarter.Change
}

func newSESConnectionFixture(t *testing.T) *sesConnectionFixture {
	t.Helper()
	base := newDomainFixture(t)
	f := &sesConnectionFixture{
		domainFixture: base,
		store:         &sesStoreRepository{fakeRepository: base.repo, domains: base.domains},
		probe: &fakeSESProbe{
			account:    mailtransport.SESAccountDetails{SendingEnabled: true, ProductionAccessEnabled: true, EnforcementStatus: "HEALTHY", Max24HourSend: 50000, MaxSendRate: 14},
			identities: map[string]bool{},
		},
	}
	s := base.service
	s.repo = f.store
	s.encryptor = crypto.NewAESEncryptorFromString("local-encryption-key-for-ses-connection-tests")
	s.newSESProbe = f.probe.build
	s.recordAudit = func(_ context.Context, change auditstarter.Change) { f.audits = append(f.audits, change) }
	return f
}

func (f *sesConnectionFixture) connect(t *testing.T) *SESConnection {
	t.Helper()
	row, err := f.service.ConnectSESConnection(context.Background(), testSESDomainOrg, testCreator, SESConnectionInput{
		AccessKeyID: testSESKeyID, SecretAccessKey: testSESSecret, Region: testSESRegion,
	})
	require.NoError(t, err)
	return row
}

func (f *sesConnectionFixture) addDomain(id, org uint, name string) *domain.MailDomain {
	d := &domain.MailDomain{ID: id, OrganizationID: org, Name: name, Status: domain.MailDomainStatusVerified, Capability: domain.MailDomainSendOnly, Records: []domain.MailDomainRecord{}}
	f.domains.domains[id] = d
	return d
}

func TestSESConnectionValidatesInputBeforeCallingSES(t *testing.T) {
	f := newSESConnectionFixture(t)
	valid := SESConnectionInput{AccessKeyID: testSESKeyID, SecretAccessKey: testSESSecret, Region: testSESRegion}
	for name, mutate := range map[string]func(*SESConnectionInput){
		"access_key_id":     func(in *SESConnectionInput) { in.AccessKeyID = "ASIAABCDEFGHIJKLWXYZ" },
		"secret_access_key": func(in *SESConnectionInput) { in.SecretAccessKey = "short" },
		"region":            func(in *SESConnectionInput) { in.Region = "cn-north-1" },
		"configuration_set": func(in *SESConnectionInput) { in.ConfigurationSet = "bad name!" },
	} {
		t.Run(name, func(t *testing.T) {
			input := valid
			mutate(&input)
			_, err := f.service.ConnectSESConnection(context.Background(), testSESDomainOrg, testCreator, input)
			var field *sesConnectionFieldError
			require.ErrorAs(t, err, &field)
			assert.Equal(t, name, field.Field)
			assert.ErrorIs(t, err, ErrMailSESConnectionInvalid)
		})
	}
	assert.Empty(t, f.probe.calls)
	assert.Nil(t, f.store.connection)
}

func TestSESConnectionStoresEncryptedCredentialsAndMasksTheKey(t *testing.T) {
	f := newSESConnectionFixture(t)
	row, err := f.service.ConnectSESConnection(context.Background(), testSESDomainOrg, testCreator, SESConnectionInput{
		AccessKeyID: "  " + testSESKeyID + " ", SecretAccessKey: testSESSecret, Region: " EU-WEST-1 ", ConfigurationSet: "tracking",
	})
	require.NoError(t, err)
	assert.Equal(t, []string{"account", "configuration_set:tracking"}, f.probe.calls)
	require.Len(t, f.probe.creds, 1)
	assert.Equal(t, mailtransport.SESConnectionCredentials{Region: testSESRegion, AccessKeyID: testSESKeyID, SecretAccessKey: testSESSecret, Timeout: config.DefaultMailboxRequestTimeout}, f.probe.creds[0])

	stored := f.store.connection
	require.NotNil(t, stored)
	assert.Equal(t, testSESRegion, stored.Region)
	assert.Equal(t, "WXYZ", stored.AccessKeyLast4)
	assert.NotContains(t, stored.AccessKeyCipher, testSESKeyID)
	assert.NotContains(t, stored.SecretCipher, testSESSecret)
	keyID, secret, err := f.service.decryptSESConnection(stored)
	require.NoError(t, err)
	assert.Equal(t, testSESKeyID, keyID)
	assert.Equal(t, testSESSecret, secret)
	assert.True(t, stored.SendingEnabled)
	assert.True(t, stored.ProductionAccess)
	assert.Equal(t, 50000.0, stored.Max24HourSend)
	assert.Equal(t, f.now, stored.VerifiedAt)

	assert.Equal(t, "AKIA************WXYZ", row.MaskedAccessKeyID())
	envelope := toSESConnectionEnvelope(row)
	require.NotNil(t, envelope.Connection)
	assert.Equal(t, "AKIA************WXYZ", envelope.Connection.AccessKeyIDMasked)
	assert.NotContains(t, fmt.Sprintf("%+v", *envelope.Connection), testSESSecret)
	assert.NotContains(t, fmt.Sprintf("%+v", *envelope.Connection), testSESKeyID)

	require.Len(t, f.audits, 1)
	assert.Equal(t, "connect", f.audits[0].Action)
	assert.Equal(t, sesConnectionAuditResource, f.audits[0].Resource)
	assertNoSecretInAudit(t, f.audits)
}

func assertNoSecretInAudit(t *testing.T, audits []auditstarter.Change) {
	t.Helper()
	dump := fmt.Sprintf("%+v", audits)
	for _, secret := range []string{testSESKeyID, testSESSecret, testSESKeyID2, testSESSecret2} {
		assert.NotContains(t, dump, secret)
	}
}

func TestSESConnectionMapsProviderFailuresAndStoresNothing(t *testing.T) {
	rejected := &mailtransport.Error{Code: "ses.unrecognized_client_exception", Responded: true, StatusCode: http.StatusForbidden, Permanent: true}
	unavailable := &mailtransport.Error{Code: "provider.http_503", Responded: true, StatusCode: http.StatusServiceUnavailable}
	for name, tc := range map[string]struct {
		accountErr, configErr error
		want                  error
	}{
		"rejected credentials":   {accountErr: rejected, want: ErrMailSESCredentialsRejected},
		"unreachable":            {accountErr: unavailable, want: ErrMailSESProviderFailed},
		"unknown configuration":  {configErr: mailtransport.ErrSESResourceNotFound, want: ErrMailSESConfigurationSetNotFound},
		"configuration rejected": {configErr: rejected, want: ErrMailSESCredentialsRejected},
	} {
		t.Run(name, func(t *testing.T) {
			f := newSESConnectionFixture(t)
			f.probe.accountErr, f.probe.configErr = tc.accountErr, tc.configErr
			_, err := f.service.ConnectSESConnection(context.Background(), testSESDomainOrg, testCreator, SESConnectionInput{
				AccessKeyID: testSESKeyID, SecretAccessKey: testSESSecret, Region: testSESRegion, ConfigurationSet: "tracking",
			})
			require.ErrorIs(t, err, tc.want)
			assert.Nil(t, f.store.connection)
			assert.Empty(t, f.audits)
		})
	}
}

func TestSESConnectionRotationKeepsIDAndChecksBoundIdentities(t *testing.T) {
	f := newSESConnectionFixture(t)
	ctx := context.Background()
	first := f.connect(t)
	f.addDomain(1, testSESDomainOrg, "mail.acme.test")
	f.probe.identities["mail.acme.test"] = true
	_, err := f.service.BindDomainSESConnection(ctx, testSESDomainOrg, 1)
	require.NoError(t, err)

	_, err = f.service.ConnectSESConnection(ctx, testSESDomainOrg, testCreator, SESConnectionInput{
		AccessKeyID: testSESKeyID2, SecretAccessKey: testSESSecret2, Region: "us-east-1",
	})
	require.ErrorIs(t, err, ErrMailSESConnectionInUse, "a region change while domains are bound is refused")

	// The replacement key cannot send for the bound domain: the working key stays.
	f.probe.identities["mail.acme.test"] = false
	_, err = f.service.ConnectSESConnection(ctx, testSESDomainOrg, testCreator, SESConnectionInput{
		AccessKeyID: testSESKeyID2, SecretAccessKey: testSESSecret2, Region: testSESRegion,
	})
	require.ErrorIs(t, err, ErrMailSESIdentityNotVerified)
	keyID, _, err := f.service.decryptSESConnection(f.store.connection)
	require.NoError(t, err)
	assert.Equal(t, testSESKeyID, keyID)

	f.probe.identities["mail.acme.test"] = true
	rotated, err := f.service.ConnectSESConnection(ctx, testSESDomainOrg, 4242, SESConnectionInput{
		AccessKeyID: testSESKeyID2, SecretAccessKey: testSESSecret2, Region: testSESRegion,
	})
	require.NoError(t, err)
	assert.Equal(t, first.ID, rotated.ID)
	assert.Equal(t, uint(testCreator), rotated.CreatedBy, "rotation keeps the original creator")
	keyID, secret, err := f.service.decryptSESConnection(f.store.connection)
	require.NoError(t, err)
	assert.Equal(t, testSESKeyID2, keyID)
	assert.Equal(t, testSESSecret2, secret)
	require.NotNil(t, f.domains.domains[1].SESConnectionID)
	assert.Equal(t, first.ID, *f.domains.domains[1].SESConnectionID)

	last := f.audits[len(f.audits)-1]
	assert.Equal(t, "rotate", last.Action)
	assert.Equal(t, "AKIA************WXYZ", last.Changes["access_key_id"].Before)
	assert.Equal(t, "AKIA************9876", last.Changes["access_key_id"].After)
	assertNoSecretInAudit(t, f.audits)
}

func TestSESConnectionBindingRequiresAVerifiedIdentityInTheOrganizationAccount(t *testing.T) {
	f := newSESConnectionFixture(t)
	ctx := context.Background()
	f.addDomain(1, testSESDomainOrg, "mail.acme.test")
	f.addDomain(2, 8, "other.test")

	_, err := f.service.BindDomainSESConnection(ctx, testSESDomainOrg, 1)
	require.ErrorIs(t, err, ErrMailSESConnectionNotFound)

	row := f.connect(t)
	_, err = f.service.BindDomainSESConnection(ctx, testSESDomainOrg, 1)
	require.ErrorIs(t, err, ErrMailSESIdentityNotVerified, "a missing identity cannot be bound")
	f.probe.identities["mail.acme.test"] = false
	_, err = f.service.BindDomainSESConnection(ctx, testSESDomainOrg, 1)
	require.ErrorIs(t, err, ErrMailSESIdentityNotVerified)
	assert.Nil(t, f.domains.domains[1].SESConnectionID)

	_, err = f.service.BindDomainSESConnection(ctx, testSESDomainOrg, 2)
	require.ErrorIs(t, err, ErrMailDomainNotFound, "another organization's domain is not found")

	f.probe.identities["mail.acme.test"] = true
	bound, err := f.service.BindDomainSESConnection(ctx, testSESDomainOrg, 1)
	require.NoError(t, err)
	require.NotNil(t, bound.SESConnectionID)
	assert.Equal(t, row.ID, *bound.SESConnectionID)
	assert.True(t, toMailDomainResponse(bound).SESConnectionBound)

	require.ErrorIs(t, f.service.DisconnectSESConnection(ctx, testSESDomainOrg), ErrMailSESConnectionInUse)
	require.NoError(t, f.service.UnbindDomainSESConnection(ctx, testSESDomainOrg, 1))
	require.NoError(t, f.service.UnbindDomainSESConnection(ctx, testSESDomainOrg, 1), "unbinding is idempotent")
	assert.Nil(t, f.domains.domains[1].SESConnectionID)
	require.ErrorIs(t, f.service.UnbindDomainSESConnection(ctx, testSESDomainOrg, 2), ErrMailDomainNotFound)

	require.NoError(t, f.service.DisconnectSESConnection(ctx, testSESDomainOrg))
	assert.Nil(t, f.store.connection)
	require.ErrorIs(t, f.service.DisconnectSESConnection(ctx, testSESDomainOrg), ErrMailSESConnectionNotFound)

	var actions []string
	for _, change := range f.audits {
		actions = append(actions, change.Action)
	}
	assert.Equal(t, []string{"connect", "bind_domain", "unbind_domain", "disconnect"}, actions)
	assert.Equal(t, "mail.acme.test", f.audits[1].Metadata["domain"])
}

func TestSESConnectionCheckRefreshesTheSnapshot(t *testing.T) {
	f := newSESConnectionFixture(t)
	ctx := context.Background()
	_, err := f.service.CheckSESConnection(ctx, testSESDomainOrg)
	require.ErrorIs(t, err, ErrMailSESConnectionNotFound)
	f.connect(t)
	f.probe.account = mailtransport.SESAccountDetails{SendingEnabled: false, EnforcementStatus: "PROBATION", Max24HourSend: 200, MaxSendRate: 1}
	checked, err := f.service.CheckSESConnection(ctx, testSESDomainOrg)
	require.NoError(t, err)
	assert.False(t, checked.SendingEnabled)
	assert.Equal(t, "PROBATION", f.store.connection.EnforcementStatus)
	assert.Equal(t, testSESKeyID, f.probe.creds[len(f.probe.creds)-1].AccessKeyID, "the check uses the stored credentials")

	f.probe.accountErr = &mailtransport.Error{Code: "ses.unrecognized_client_exception", Responded: true, StatusCode: http.StatusForbidden}
	_, err = f.service.CheckSESConnection(ctx, testSESDomainOrg)
	require.ErrorIs(t, err, ErrMailSESCredentialsRejected)
}

func TestSESConnectionRateLimitsCallsToSES(t *testing.T) {
	f := newSESConnectionFixture(t)
	f.service.sesConnectionLimits = newSESConnectionLimit(nil)
	f.connect(t)
	var err error
	for range sesConnectionChecksPerMinute {
		_, err = f.service.CheckSESConnection(context.Background(), testSESDomainOrg)
	}
	var retry *RetryAfterError
	require.ErrorAs(t, err, &retry)
	assert.ErrorIs(t, err, ErrMailSESConnectionRateLimited)
	_, err = f.service.GetSESConnection(context.Background(), testSESDomainOrg)
	require.NoError(t, err, "reads are not limited")
}

func TestSESConnectionNeedsTheEncryptionKeyAndCustomDomains(t *testing.T) {
	f := newSESConnectionFixture(t)
	f.service.encryptor = nil
	_, err := f.service.GetSESConnection(context.Background(), testSESDomainOrg)
	require.ErrorIs(t, err, ErrMailDomainsDisabled)
	f = newSESConnectionFixture(t)
	f.service.settings.CustomDomainsEnabled = false
	f.service.settings.SESOwnDNSEnabled = false
	require.ErrorIs(t, f.service.DisconnectSESConnection(context.Background(), testSESDomainOrg), ErrMailDomainsDisabled)
}

func TestSESConnectionWorksWithOwnDNSDomainsAlone(t *testing.T) {
	f := newSESConnectionFixture(t)
	f.service.settings.CustomDomainsEnabled = false
	f.service.settings.SESOwnDNSEnabled = true
	_, err := f.service.GetSESConnection(context.Background(), testSESDomainOrg)
	require.NotErrorIs(t, err, ErrMailDomainsDisabled, "an SES-only instance with own-DNS domains needs no Cloudflare")
}

// recordingSESFactory builds organization SES transports that record their configuration.
type recordingSESFactory struct {
	configs []config.MailboxConfig
	client  *recordingSESClient
}

func (r *recordingSESFactory) build(cfg config.MailboxConfig) mailtransport.Transport {
	r.configs = append(r.configs, cfg)
	return mailtransport.NewSESWithClient(r.client, cfg.SESConfigurationSet)
}

func TestBoundDomainSendsThroughTheOrganizationSESAccountForEveryPolicy(t *testing.T) {
	message := mailtransport.Message{FromAddress: "team@mail.acme.test", To: []string{"user@example.com"}, Subject: "s", TextBody: "b"}
	for _, policy := range []domain.OutboundProviderPolicy{
		domain.OutboundProviderPolicyCloudflare, domain.OutboundProviderPolicySES,
		domain.OutboundProviderPolicyCloudflareThenSES, domain.OutboundProviderPolicyRoundRobin,
	} {
		t.Run(string(policy), func(t *testing.T) {
			f := newSESConnectionFixture(t)
			ctx := context.Background()
			row, err := f.service.ConnectSESConnection(ctx, testSESDomainOrg, testCreator, SESConnectionInput{
				AccessKeyID: testSESKeyID, SecretAccessKey: testSESSecret, Region: testSESRegion, ConfigurationSet: "tracking",
			})
			require.NoError(t, err)
			cloudflareID := "cf-1"
			d := f.addDomain(1, testSESDomainOrg, "mail.acme.test")
			d.CloudflareConnectionID = &cloudflareID
			d.SESConnectionID = &row.ID
			f.repo.sendPolicies = map[uint]domain.OrganizationSendPolicy{testSESDomainOrg: {OutboundProviderPolicy: policy}}

			instanceSES := &recordingSESClient{}
			cloudflare := &fakeTransport{result: mailtransport.Result{Provider: config.MailboxProviderCloudflare}}
			f.service.transport = cloudflare
			f.service.cloudflareTransport = cloudflare
			f.service.sesTransport = mailtransport.NewSESWithClient(instanceSES, "")
			organization := &recordingSESFactory{client: &recordingSESClient{nextID: "org-ses-1"}}
			f.service.newOrganizationSES = organization.build

			result, err := f.service.sendWithConnection(ctx, testSESDomainOrg, message)
			require.NoError(t, err)
			assert.Equal(t, config.MailboxProviderSES, result.Provider)
			assert.Equal(t, "org-ses-1", result.MessageID)
			require.Len(t, organization.configs, 1)
			cfg := organization.configs[0]
			assert.Equal(t, testSESRegion, cfg.SESRegion)
			assert.Equal(t, testSESKeyID, cfg.SESAccessKeyID)
			assert.Equal(t, testSESSecret, cfg.SESSecretAccessKey)
			assert.Equal(t, "tracking", cfg.SESConfigurationSet)
			assert.Empty(t, cfg.SESEndpoint, "organization sends use the fixed AWS endpoint")
			require.Len(t, organization.client.inputs, 1)
			assert.Equal(t, "tracking", organization.client.inputs[0].ConfigurationSet)
			assert.Empty(t, cloudflare.sent, "instance Cloudflare is never used for a bound domain")
			assert.Empty(t, instanceSES.inputs, "instance SES is never used for a bound domain")
			assert.Empty(t, f.repo.nextProviderSES, "a bound domain takes no rotation turn")

			// A provider failure does not fall back to the instance providers.
			organization.client.err = &mailtransport.Error{Code: "provider.http_503", Responded: true, StatusCode: http.StatusServiceUnavailable}
			_, err = f.service.sendWithConnection(ctx, testSESDomainOrg, message)
			require.Error(t, err)
			assert.Empty(t, cloudflare.sent)
			assert.Empty(t, instanceSES.inputs)
		})
	}
}

func TestBoundDomainFailsClosedWhenItsConnectionIsUnusable(t *testing.T) {
	f := newSESConnectionFixture(t)
	ctx := context.Background()
	message := mailtransport.Message{FromAddress: "team@mail.acme.test", To: []string{"user@example.com"}, Subject: "s", TextBody: "b"}
	cloudflare := &fakeTransport{}
	f.service.transport = cloudflare
	organization := &recordingSESFactory{client: &recordingSESClient{}}
	f.service.newOrganizationSES = organization.build
	stale := "00000000-0000-0000-0000-000000000000"
	d := f.addDomain(1, testSESDomainOrg, "mail.acme.test")
	d.SESConnectionID = &stale

	_, err := f.service.sendWithConnection(ctx, testSESDomainOrg, message)
	var transportErr *mailtransport.Error
	require.ErrorAs(t, err, &transportErr)
	assert.Equal(t, sesConnectionUnavailableCode, transportErr.Code)
	assert.True(t, transportErr.Permanent)
	code, mapped := classifySendError(err)
	assert.Equal(t, sesConnectionUnavailableCode, code)
	assert.ErrorIs(t, mapped, ErrMailDeliveryFailed)

	// A connection whose ID differs from the binding is not used either.
	f.connect(t)
	_, err = f.service.sendWithConnection(ctx, testSESDomainOrg, message)
	require.ErrorAs(t, err, &transportErr)
	assert.Equal(t, sesConnectionUnavailableCode, transportErr.Code)

	// Another organization's bound domain is refused.
	d.SESConnectionID = &f.store.connection.ID
	_, err = f.service.sendWithConnection(ctx, 8, message)
	require.ErrorIs(t, err, ErrMailDomainsDisabled)

	assert.Empty(t, cloudflare.sent)
	assert.Empty(t, organization.configs)

	// An unbound domain keeps the instance routing.
	d.SESConnectionID = nil
	_, err = f.service.sendWithConnection(ctx, testSESDomainOrg, message)
	require.NoError(t, err)
	assert.Len(t, cloudflare.sent, 1)
	assert.True(t, strings.HasSuffix(cloudflare.sent[0].FromAddress, "@mail.acme.test"))
	assert.False(t, errors.Is(err, ErrMailDomainsDisabled))
}
