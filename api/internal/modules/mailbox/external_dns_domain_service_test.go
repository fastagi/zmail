package mailbox

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
)

type fakeSESIdentityClient struct {
	mu           sync.Mutex
	identities   map[string]mailtransport.SESDomainIdentity
	createCalls  []string
	mailFroms    map[string]string
	deleteCalls  []string
	createErr    error
	getErr       error
	setMailErr   error
	deleteErr    error
	nextTokenSeq int
}

func newFakeSESIdentityClient() *fakeSESIdentityClient {
	return &fakeSESIdentityClient{
		identities: map[string]mailtransport.SESDomainIdentity{},
		mailFroms:  map[string]string{},
	}
}

func (f *fakeSESIdentityClient) CreateDomainIdentity(_ context.Context, domainName string) (mailtransport.SESDomainIdentity, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.createErr != nil {
		return mailtransport.SESDomainIdentity{}, f.createErr
	}
	f.createCalls = append(f.createCalls, domainName)
	if existing, ok := f.identities[domainName]; ok {
		return existing, nil
	}
	f.nextTokenSeq++
	tokens := []string{"dkim1tok", "dkim2tok", "dkim3tok"}
	id := mailtransport.SESDomainIdentity{
		Domain:                   domainName,
		DKIMTokens:               tokens,
		DKIMStatus:               "PENDING",
		VerifiedForSendingStatus: false,
		MailFromDomainStatus:     "PENDING",
	}
	f.identities[domainName] = id
	return id, nil
}

func (f *fakeSESIdentityClient) GetDomainIdentity(_ context.Context, domainName string) (mailtransport.SESDomainIdentity, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.getErr != nil {
		return mailtransport.SESDomainIdentity{}, f.getErr
	}
	id, ok := f.identities[domainName]
	if !ok {
		return mailtransport.SESDomainIdentity{}, mailtransport.ErrSESIdentityNotFound
	}
	return id, nil
}

func (f *fakeSESIdentityClient) SetMailFrom(_ context.Context, domainName, mailFromDomain string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.setMailErr != nil {
		return f.setMailErr
	}
	f.mailFroms[domainName] = mailFromDomain
	id := f.identities[domainName]
	id.MailFromDomain = mailFromDomain
	if id.MailFromDomainStatus == "" {
		id.MailFromDomainStatus = "PENDING"
	}
	f.identities[domainName] = id
	return nil
}

func (f *fakeSESIdentityClient) DeleteDomainIdentity(_ context.Context, domainName string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.deleteErr != nil {
		return f.deleteErr
	}
	f.deleteCalls = append(f.deleteCalls, domainName)
	delete(f.identities, domainName)
	delete(f.mailFroms, domainName)
	return nil
}

func (f *fakeSESIdentityClient) markVerified(domainName string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	id := f.identities[domainName]
	id.DKIMStatus = "SUCCESS"
	id.VerifiedForSendingStatus = true
	id.MailFromDomainStatus = "SUCCESS"
	f.identities[domainName] = id
}

type fakePublicDNS struct {
	mu       sync.Mutex
	txt      map[string][]string
	mx       map[string][]*net.MX
	cname    map[string]string
	ns       map[string][]*net.NS
	txtErr   error
	mxErr    error
	cnameErr error
	onTXT    func(ctx context.Context, name string)
	onCNAME  func(ctx context.Context)
	onNS     func(ctx context.Context)
}

func newFakePublicDNS() *fakePublicDNS {
	return &fakePublicDNS{
		txt:   map[string][]string{},
		mx:    map[string][]*net.MX{},
		cname: map[string]string{},
		ns:    map[string][]*net.NS{},
	}
}

func (f *fakePublicDNS) LookupTXT(ctx context.Context, name string) ([]string, error) {
	f.mu.Lock()
	hook := f.onTXT
	f.mu.Unlock()
	if hook != nil {
		hook(ctx, name)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.txtErr != nil {
		return nil, f.txtErr
	}
	records, ok := f.txt[strings.ToLower(name)]
	if !ok {
		return nil, &net.DNSError{Name: name, IsNotFound: true}
	}
	return append([]string(nil), records...), nil
}

func (f *fakePublicDNS) LookupMX(_ context.Context, name string) ([]*net.MX, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.mxErr != nil {
		return nil, f.mxErr
	}
	records, ok := f.mx[strings.ToLower(name)]
	if !ok {
		return nil, &net.DNSError{Name: name, IsNotFound: true}
	}
	return append([]*net.MX(nil), records...), nil
}

func (f *fakePublicDNS) LookupCNAME(ctx context.Context, name string) (string, error) {
	f.mu.Lock()
	hook := f.onCNAME
	cnameErr := f.cnameErr
	target, ok := f.cname[strings.ToLower(name)]
	f.mu.Unlock()
	if hook != nil {
		hook(ctx)
	}
	if cnameErr != nil {
		return "", cnameErr
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if !ok {
		return "", &net.DNSError{Name: name, IsNotFound: true}
	}
	return target, nil
}

func (f *fakePublicDNS) LookupNS(ctx context.Context, name string) ([]*net.NS, error) {
	f.mu.Lock()
	hook := f.onNS
	records, ok := f.ns[strings.ToLower(name)]
	f.mu.Unlock()
	if hook != nil {
		hook(ctx)
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if !ok {
		return nil, &net.DNSError{Name: name, IsNotFound: true}
	}
	return append([]*net.NS(nil), records...), nil
}

func (f *fakePublicDNS) publishFullOwnDNS(domainName, token string, dkimTokens []string, includeMX bool) {
	const region = "ap-northeast-1"
	f.mu.Lock()
	defer f.mu.Unlock()
	f.txt["_zmail-verify."+domainName] = []string{"zmail-verify=" + token}
	if includeMX {
		f.mx[domainName] = []*net.MX{{Host: "inbound-smtp." + region + ".amazonaws.com", Pref: 10}}
	}
	for _, tok := range dkimTokens {
		f.cname[tok+"._domainkey."+domainName] = tok + ".dkim.amazonses.com"
	}
	bounce := "zmail-bounce." + domainName
	f.mx[bounce] = []*net.MX{{Host: "feedback-smtp." + region + ".amazonaws.com", Pref: 10}}
	f.txt[bounce] = []string{"v=spf1 include:amazonses.com ~all"}
	f.txt[domainName] = []string{"v=spf1 include:amazonses.com ~all"}
	f.txt["_dmarc."+domainName] = []string{"v=DMARC1; p=none;"}
}

type externalDNSFixture struct {
	*domainFixture
	ses *fakeSESIdentityClient
	dns *fakePublicDNS
	now time.Time
}

func newExternalDNSFixture(t *testing.T) *externalDNSFixture {
	t.Helper()
	base := newDomainFixture(t)
	ses := newFakeSESIdentityClient()
	dns := newFakePublicDNS()
	f := &externalDNSFixture{
		domainFixture: base,
		ses:           ses,
		dns:           dns,
		now:           time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC),
	}
	base.service.settings.SESOwnDNSEnabled = true
	base.service.settings.SESRegion = "ap-northeast-1"
	base.service.settings.SESInboundBucket = "zmail-inbound"
	base.service.settings.SESInboundQueueURL = "https://sqs.ap-northeast-1.amazonaws.com/123456789012/zmail-inbound"
	base.service.sesIdentity = ses
	base.service.publicDNS = dns
	base.service.mxResolver = dns
	base.service.nsResolver = dns
	base.service.now = func() time.Time { return f.now }
	return f
}

func TestExternalDNSDomainFlagOffPreservesExistingBehavior(t *testing.T) {
	base := newDomainFixture(t)
	// Default flag is OFF.
	if base.service.settings.SESOwnDNSEnabled {
		t.Fatal("SESOwnDNSEnabled must default to false")
	}
	_, err := base.service.ConnectMailDomainWithMode(
		context.Background(), 1, 1, "own.example.com", domain.MailDomainSendReceive, domain.MailDomainDNSModeExternalDNSSES,
	)
	if !errors.Is(err, ErrMailDomainsDisabled) {
		t.Fatalf("ConnectMailDomainWithMode with flag off err = %v; want ErrMailDomainsDisabled", err)
	}

	// With the flag off the preview still names the DNS host and the SPF to merge into, but an
	// Amazon SES inbound MX is somebody else's mail service.
	dns := newFakePublicDNS()
	dns.ns["example.com"] = []*net.NS{{Host: "ns1.huaweicloud-dns.com."}}
	dns.txt["own.example.com"] = []string{"v=spf1 include:spf.example.net ~all"}
	dns.mx["own.example.com"] = []*net.MX{{Host: "inbound-smtp.us-east-1.amazonaws.com", Pref: 10}}
	base.service.publicDNS = dns
	base.service.mxResolver = dns
	preview, err := base.service.PreviewMailDomain(context.Background(), "own.example.com")
	if err != nil {
		t.Fatalf("PreviewMailDomain: %v", err)
	}
	if preview.HasCNAMEConflict || preview.DetectedDNSProvider != "huawei_cloud" ||
		preview.ExistingSPF != "v=spf1 include:spf.example.net ~all" ||
		preview.SuggestedCapability != domain.MailDomainSendOnly {
		t.Fatalf("PreviewMailDomain with flag off = %+v", preview)
	}
}

func TestExternalDNSSingleScreenHappyPathAndMailboxCreation(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	created, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "acme.example.com", domain.MailDomainSendReceive, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("ConnectMailDomainWithMode: %v", err)
	}
	if created.DNSMode != domain.MailDomainDNSModeExternalDNSSES ||
		created.Status != domain.MailDomainStatusPending ||
		len(created.VerificationToken) != 43 ||
		len(created.SESDKIMTokens) != 3 ||
		created.SESRegion != "ap-northeast-1" {
		t.Fatalf("created = %+v", created)
	}
	if len(created.Records) != 9 {
		t.Fatalf("initial records len = %d; want 9", len(created.Records))
	}

	// Publish all DNS records, but SES is still PENDING -> domain stays pending with propagating error code.
	f.dns.publishFullOwnDNS("acme.example.com", created.VerificationToken, created.SESDKIMTokens, true)
	propagating, err := f.service.CheckMailDomain(ctx, 1, created.ID)
	if err != nil {
		t.Fatalf("CheckMailDomain (propagating): %v", err)
	}
	if propagating.Status != domain.MailDomainStatusPending || propagating.LastErrorCode != DomainErrorProviderPropagating {
		t.Fatalf("propagating = status:%s code:%s", propagating.Status, propagating.LastErrorCode)
	}

	// Mark SES identity verified -> domain verifies.
	f.ses.markVerified("acme.example.com")
	verified, err := f.service.CheckMailDomain(ctx, 1, created.ID)
	if err != nil {
		t.Fatalf("CheckMailDomain (verified): %v", err)
	}
	if verified.Status != domain.MailDomainStatusVerified || verified.VerifiedAt == nil {
		t.Fatalf("verified = %+v", verified)
	}

	// Creating a mailbox on an external_dns_ses domain must NOT call Cloudflare CreateRoutingRule.
	f.zones.ruleErr = errors.New("cloudflare routing rule must not be called")
	mb, err := f.service.CreateMailbox(ctx, as(1), sharedInput("hello", "", "acme.example.com"))
	if err != nil {
		t.Fatalf("CreateMailbox on external_dns_ses: %v", err)
	}
	if mb.Address != "hello@acme.example.com" || mb.RoutingRuleID != "" {
		t.Fatalf("mailbox = %+v", mb)
	}
}

func TestExternalDNSSquattingRaceAndStageOneGate(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	// Org 1 (squatter) claims victim.com first.
	squatter, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "victim.com", domain.MailDomainSendReceive, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("squatter connect: %v", err)
	}
	// Org 2 (legitimate owner) also claims victim.com -> Stage-1-only (token gate, no duplicate SES create).
	owner, err := f.service.ConnectMailDomainWithMode(
		ctx, 2, 2, "victim.com", domain.MailDomainSendReceive, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("owner connect: %v", err)
	}
	if owner.VerificationToken == squatter.VerificationToken {
		t.Fatal("each organization must get an independent cryptographic verification token")
	}
	if len(owner.SESDKIMTokens) != 0 || len(owner.Records) != 1 || owner.Records[0].Purpose != domain.MailDomainRecordPurposeVerification {
		t.Fatalf("competing claim must start in Stage-1-only mode: %+v", owner)
	}

	// Legitimate owner publishes its _zmail-verify token first -> advances to Stage 2 with DKIM tokens.
	f.dns.txt["_zmail-verify.victim.com"] = []string{"zmail-verify=" + owner.VerificationToken}
	stage2, err := f.service.CheckMailDomain(ctx, 2, owner.ID)
	if err != nil {
		t.Fatalf("owner Stage 1 check: %v", err)
	}
	if len(stage2.SESDKIMTokens) != 3 || stage2.Status != domain.MailDomainStatusPending {
		t.Fatalf("owner after Stage 1 = %+v", stage2)
	}

	// Even if SES is already verified, squatter cannot verify without matching _zmail-verify token.
	f.ses.markVerified("victim.com")
	f.dns.publishFullOwnDNS("victim.com", owner.VerificationToken, stage2.SESDKIMTokens, true)
	squatterCheck, err := f.service.CheckMailDomain(ctx, 1, squatter.ID)
	if err != nil {
		t.Fatalf("squatter check: %v", err)
	}
	if squatterCheck.Status != domain.MailDomainStatusPending {
		t.Fatalf("squatter must not verify with owner's token: status=%s", squatterCheck.Status)
	}
	if squatterCheck.Records[0].Status != domain.MailDomainRecordConflict {
		t.Fatalf("squatter verification record = %+v; want conflict", squatterCheck.Records[0])
	}

	// Legitimate owner verifies and invalidates squatter's pending claim.
	verified, err := f.service.CheckMailDomain(ctx, 2, owner.ID)
	if err != nil {
		t.Fatalf("owner verify: %v", err)
	}
	if verified.Status != domain.MailDomainStatusVerified {
		t.Fatalf("owner status = %s; want verified", verified.Status)
	}
	if _, err := f.domains.FindDomain(ctx, 1, squatter.ID); !errors.Is(err, ErrMailDomainNotFound) {
		t.Fatalf("squatter pending claim should be invalidated/removed, got err = %v", err)
	}
}

func TestExternalDNSCrossOrgAncestorDescendantBlock(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	// Org 1 connects and verifies example.com.
	apexDom, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "example.com", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect apex: %v", err)
	}
	f.dns.publishFullOwnDNS("example.com", apexDom.VerificationToken, apexDom.SESDKIMTokens, false)
	f.ses.markVerified("example.com")
	if _, checkMailDomainErr := f.service.CheckMailDomain(ctx, 1, apexDom.ID); checkMailDomainErr != nil {
		t.Fatalf("verify apex: %v", checkMailDomainErr)
	}

	// Org 2 is blocked from claiming descendant sub.example.com.
	if _, connectMailDomainWithModeErr := f.service.ConnectMailDomainWithMode(
		ctx, 2, 2, "sub.example.com", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	); !errors.Is(connectMailDomainWithModeErr, ErrMailDomainTaken) {
		t.Fatalf("cross-org descendant err = %v; want ErrMailDomainTaken", connectMailDomainWithModeErr)
	}

	// Same org (Org 1) IS allowed to connect its own subdomain with a distinct token.
	sameOrgSub, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "sub.example.com", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("same-org subdomain connect: %v", err)
	}
	if sameOrgSub.VerificationToken == apexDom.VerificationToken {
		t.Fatal("same-org subdomain must get its own verification token")
	}

	// Reverse direction: Org 1 verifies mail.other.test -> Org 2 blocked from claiming ancestor other.test.
	subDom, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "mail.other.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect sub: %v", err)
	}
	f.dns.publishFullOwnDNS("mail.other.test", subDom.VerificationToken, subDom.SESDKIMTokens, false)
	f.ses.markVerified("mail.other.test")
	if _, err := f.service.CheckMailDomain(ctx, 1, subDom.ID); err != nil {
		t.Fatalf("verify sub: %v", err)
	}
	if _, err := f.service.ConnectMailDomainWithMode(
		ctx, 2, 2, "other.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	); !errors.Is(err, ErrMailDomainTaken) {
		t.Fatalf("cross-org ancestor err = %v; want ErrMailDomainTaken", err)
	}
}

func TestExternalDNSPerOrgPendingCap(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	for _, name := range []string{"a.test", "b.test", "c.test"} {
		if _, err := f.service.ConnectMailDomainWithMode(
			ctx, 1, 1, name, domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
		); err != nil {
			t.Fatalf("connect %s: %v", name, err)
		}
	}
	if _, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "d.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	); !errors.Is(err, ErrMailDomainLimitReached) {
		t.Fatalf("4th pending claim err = %v; want ErrMailDomainLimitReached", err)
	}
}

func TestExternalDNSDeleteCleansUpSESIdentityAndPreventsDanglingHijack(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	first, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "former.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect first: %v", err)
	}
	f.dns.publishFullOwnDNS("former.test", first.VerificationToken, first.SESDKIMTokens, false)
	f.ses.markVerified("former.test")
	if _, checkMailDomainErr2 := f.service.CheckMailDomain(ctx, 1, first.ID); checkMailDomainErr2 != nil {
		t.Fatalf("verify first: %v", checkMailDomainErr2)
	}

	if deleteMailDomainErr := f.service.DeleteMailDomain(ctx, 1, first.ID); deleteMailDomainErr != nil {
		t.Fatalf("DeleteMailDomain: %v", deleteMailDomainErr)
	}
	if len(f.ses.deleteCalls) != 1 || f.ses.deleteCalls[0] != "former.test" {
		t.Fatalf("SES deleteCalls = %v; want [former.test]", f.ses.deleteCalls)
	}

	// Simulate an attacker connecting former.test while stale DNS + verified SES state remain.
	attacker, err := f.service.ConnectMailDomainWithMode(
		ctx, 2, 2, "former.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("attacker connect: %v", err)
	}
	if attacker.VerificationToken == first.VerificationToken {
		t.Fatal("verification token must never be reused after deletion")
	}
	f.ses.markVerified("former.test")
	checked, err := f.service.CheckMailDomain(ctx, 2, attacker.ID)
	if err != nil {
		t.Fatalf("attacker check: %v", err)
	}
	if checked.Status != domain.MailDomainStatusPending {
		t.Fatalf("attacker verified using stale SES status alone: %+v", checked)
	}
}

func TestExternalDNSEnableReceivingUpgradesWithoutCloudflare(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()
	f.zones.routingErr = errors.New("cloudflare EnableRouting must not be called")

	dom, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "upgrade.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect send_only: %v", err)
	}
	f.dns.publishFullOwnDNS("upgrade.test", dom.VerificationToken, dom.SESDKIMTokens, false)
	f.ses.markVerified("upgrade.test")
	verified, err := f.service.CheckMailDomain(ctx, 1, dom.ID)
	if err != nil || verified.Status != domain.MailDomainStatusVerified {
		t.Fatalf("verify send_only = %+v, %v", verified, err)
	}

	// Upgrade to send_receive -> transitions to pending because MX is missing, never calls Cloudflare.
	upgraded, err := f.service.EnableMailDomainReceiving(ctx, 1, dom.ID)
	if err != nil {
		t.Fatalf("EnableMailDomainReceiving: %v", err)
	}
	if upgraded.Capability != domain.MailDomainSendReceive || upgraded.Status != domain.MailDomainStatusPending {
		t.Fatalf("upgraded = capability:%s status:%s", upgraded.Capability, upgraded.Status)
	}
	foundMX := false
	for _, rec := range upgraded.Records {
		if rec.Purpose == domain.MailDomainRecordReceiving && rec.Type == "MX" && rec.Status == domain.MailDomainRecordMissing {
			foundMX = true
		}
	}
	if !foundMX {
		t.Fatalf("expected missing receiving MX record after upgrade: %+v", upgraded.Records)
	}

	// Publish SES inbound MX -> verifies again.
	f.dns.mx["upgrade.test"] = []*net.MX{{Host: "inbound-smtp.ap-northeast-1.amazonaws.com", Pref: 10}}
	reverified, err := f.service.CheckMailDomain(ctx, 1, dom.ID)
	if err != nil || reverified.Status != domain.MailDomainStatusVerified {
		t.Fatalf("reverified = %+v, %v", reverified, err)
	}
}

func TestExternalDNSPreviewDetectsCNAMEProviderAndSPF(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	f.dns.cname["shop.example.cn"] = "shop.example.cn.w.kunlunsl.com"
	f.dns.ns["example.cn"] = []*net.NS{{Host: "dns1.hichina.com"}}
	f.dns.txt["shop.example.cn"] = []string{"v=spf1 include:_spf.google.com ~all"}
	f.dns.mx["shop.example.cn"] = []*net.MX{{Host: "inbound-smtp.ap-northeast-1.amazonaws.com", Pref: 10}}

	preview, err := f.service.PreviewMailDomain(ctx, "shop.example.cn")
	if err != nil {
		t.Fatalf("PreviewMailDomain: %v", err)
	}
	if !preview.HasCNAMEConflict ||
		preview.DetectedDNSProvider != "alibaba_cloud" ||
		preview.ExistingSPF != "v=spf1 include:_spf.google.com ~all" ||
		preview.SuggestedCapability != domain.MailDomainSendReceive {
		t.Fatalf("preview = %+v", preview)
	}
}

func TestExternalDNSPollingExpiryAndDailyDriftAudit(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	// 1. Pending domain older than 14 days expires and deletes SES identity.
	stale, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "stale.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect stale: %v", err)
	}
	// Backdate CreatedAt past 14 days.
	f.domains.domains[stale.ID].CreatedAt = f.now.Add(-15 * 24 * time.Hour)

	// 2. Pending domain whose DNS is now ready gets verified on poll.
	ready, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "ready.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect ready: %v", err)
	}
	f.dns.publishFullOwnDNS("ready.test", ready.VerificationToken, ready.SESDKIMTokens, false)
	f.ses.markVerified("ready.test")

	// 3. Verified domain last checked 25 hours ago whose _zmail-verify token was removed regresses to pending.
	drifted, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "drifted.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect drifted: %v", err)
	}
	f.dns.publishFullOwnDNS("drifted.test", drifted.VerificationToken, drifted.SESDKIMTokens, false)
	f.ses.markVerified("drifted.test")
	if _, checkMailDomainErr3 := f.service.CheckMailDomain(ctx, 1, drifted.ID); checkMailDomainErr3 != nil {
		t.Fatalf("verify drifted: %v", checkMailDomainErr3)
	}
	oldCheck := f.now.Add(-25 * time.Hour)
	f.domains.domains[drifted.ID].CheckedAt = &oldCheck
	delete(f.dns.txt, "_zmail-verify.drifted.test")

	checked, err := f.service.CheckPendingZones(ctx, 20)
	if err != nil {
		t.Fatalf("CheckPendingZones: %v", err)
	}
	if checked < 3 {
		t.Fatalf("checked = %d; want >= 3", checked)
	}

	// Stale claim deleted + SES identity removed.
	if _, findDomainErr := f.domains.FindDomain(ctx, 1, stale.ID); !errors.Is(findDomainErr, ErrMailDomainNotFound) {
		t.Fatalf("expired domain still exists: err = %v", findDomainErr)
	}
	if len(f.ses.deleteCalls) != 1 || f.ses.deleteCalls[0] != "stale.test" {
		t.Fatalf("SES deleteCalls after expiry = %v; want [stale.test]", f.ses.deleteCalls)
	}

	// Ready claim verified.
	gotReady, err := f.domains.FindDomain(ctx, 1, ready.ID)
	if err != nil || gotReady.Status != domain.MailDomainStatusVerified {
		t.Fatalf("ready domain after poll = %+v, %v", gotReady, err)
	}

	// Drifted verified domain regressed to pending with DNS drift error code.
	gotDrifted, err := f.domains.FindDomain(ctx, 1, drifted.ID)
	if err != nil || gotDrifted.Status != domain.MailDomainStatusPending || gotDrifted.LastErrorCode != DomainErrorDNSDrift {
		t.Fatalf("drifted domain after audit = %+v, %v", gotDrifted, err)
	}
}

func TestExternalDNSDriftAuditKeepsVerifiedOnTransientTimeout(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	dom, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "transient.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	f.dns.publishFullOwnDNS("transient.test", dom.VerificationToken, dom.SESDKIMTokens, false)
	f.ses.markVerified("transient.test")
	if _, checkMailDomainErr4 := f.service.CheckMailDomain(ctx, 1, dom.ID); checkMailDomainErr4 != nil {
		t.Fatalf("verify: %v", checkMailDomainErr4)
	}
	oldCheck := f.now.Add(-25 * time.Hour)
	f.domains.domains[dom.ID].CheckedAt = &oldCheck
	f.dns.txtErr = context.DeadlineExceeded

	if _, checkPendingZonesErr := f.service.CheckPendingZones(ctx, 20); checkPendingZonesErr != nil {
		t.Fatalf("CheckPendingZones: %v", checkPendingZonesErr)
	}
	got, err := f.domains.FindDomain(ctx, 1, dom.ID)
	if err != nil || got.Status != domain.MailDomainStatusVerified {
		t.Fatalf("transient timeout should not regress verified domain: %+v, %v", got, err)
	}
}

func TestExternalDNSVerificationTokenOmittedFromJSON(t *testing.T) {
	raw, err := json.Marshal(&domain.MailDomain{
		ID:                1,
		Name:              "example.com",
		VerificationToken: "super-secret-verify-token",
	})
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	if strings.Contains(string(raw), "super-secret-verify-token") {
		t.Fatalf("VerificationToken leaked into JSON: %s", string(raw))
	}
}

func TestExternalDNSCompetingDeletePreservesVictimSESIdentityAndReprovisions(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	// Org 1 connects victim.com (single-screen UX provisions SES identity and stores DKIM tokens).
	victim, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "victim.com", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("victim connect: %v", err)
	}
	// Org 2 creates a competing Stage-1-only claim and immediately deletes it.
	attacker, err := f.service.ConnectMailDomainWithMode(
		ctx, 2, 2, "victim.com", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("attacker connect: %v", err)
	}
	if deleteMailDomainErr2 := f.service.DeleteMailDomain(ctx, 2, attacker.ID); deleteMailDomainErr2 != nil {
		t.Fatalf("attacker delete: %v", deleteMailDomainErr2)
	}
	if len(f.ses.deleteCalls) != 0 {
		t.Fatalf("attacker delete must not remove victim's SES identity: deleteCalls=%v", f.ses.deleteCalls)
	}

	// Simulate SES identity disappearing out-of-band; Org 1 publishing _zmail-verify must re-provision it.
	delete(f.ses.identities, "victim.com")
	f.dns.publishFullOwnDNS("victim.com", victim.VerificationToken, victim.SESDKIMTokens, false)
	checked, err := f.service.CheckMailDomain(ctx, 1, victim.ID)
	if err != nil {
		t.Fatalf("victim check after out-of-band SES deletion: %v", err)
	}
	if _, ok := f.ses.identities["victim.com"]; !ok {
		t.Fatalf("expected CheckMailDomain to re-provision missing SES identity; status=%s code=%s", checked.Status, checked.LastErrorCode)
	}
}

func TestExternalDNSPreviouslyVerifiedDomainDoesNotExpireAfter14Days(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	dom, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "prod.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	f.dns.publishFullOwnDNS("prod.test", dom.VerificationToken, dom.SESDKIMTokens, false)
	f.ses.markVerified("prod.test")
	if _, checkMailDomainErr5 := f.service.CheckMailDomain(ctx, 1, dom.ID); checkMailDomainErr5 != nil {
		t.Fatalf("verify: %v", checkMailDomainErr5)
	}

	// Day 15: owner calls EnableMailDomainReceiving (status regresses to pending until MX is added).
	f.domains.domains[dom.ID].CreatedAt = f.now.Add(-15 * 24 * time.Hour)
	if _, enableMailDomainReceivingErr := f.service.EnableMailDomainReceiving(ctx, 1, dom.ID); enableMailDomainReceivingErr != nil {
		t.Fatalf("EnableMailDomainReceiving: %v", enableMailDomainReceivingErr)
	}

	if _, checkPendingZonesErr2 := f.service.CheckPendingZones(ctx, 20); checkPendingZonesErr2 != nil {
		t.Fatalf("CheckPendingZones: %v", checkPendingZonesErr2)
	}
	got, err := f.domains.FindDomain(ctx, 1, dom.ID)
	if err != nil {
		t.Fatalf("previously-verified domain was expired and deleted: %v", err)
	}
	if got.VerifiedAt == nil || len(f.ses.deleteCalls) != 0 {
		t.Fatalf("previously-verified domain or SES identity was damaged: got=%+v deleteCalls=%v", got, f.ses.deleteCalls)
	}
}

func TestExternalDNSOnlyModeGuardsCloudflarePaths(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()
	f.service.settings.CustomDomainsEnabled = false
	f.service.zones = nil
	f.service.domainProvider = nil

	// Existing Cloudflare domain in DB must not be regressed or panicked when Cloudflare is disabled.
	cfDom := &domain.MailDomain{
		OrganizationID: 1,
		Name:           "cf.example.com",
		ZoneID:         "z-1",
		ZoneName:       "example.com",
		DNSMode:        domain.MailDomainDNSModeCloudflareOperator,
		Capability:     domain.MailDomainSendOnly,
		Status:         domain.MailDomainStatusVerified,
		CreatedBy:      1,
	}
	if err := f.domains.CreateDomain(ctx, cfDom, 10); err != nil {
		t.Fatalf("seed cf domain: %v", err)
	}

	if _, err := f.service.ListMailZones(ctx, 1); !errors.Is(err, ErrMailDomainsDisabled) {
		t.Fatalf("ListMailZones err = %v; want ErrMailDomainsDisabled", err)
	}
	if _, err := f.service.GetMailZone(ctx, 1, 1); !errors.Is(err, ErrMailDomainsDisabled) {
		t.Fatalf("GetMailZone err = %v; want ErrMailDomainsDisabled", err)
	}
	if err := f.service.DeleteMailZone(ctx, 1, 1); !errors.Is(err, ErrMailDomainsDisabled) {
		t.Fatalf("DeleteMailZone err = %v; want ErrMailDomainsDisabled", err)
	}
	if err := f.service.ReleasePendingZone(ctx, "example.com", false); !errors.Is(err, ErrMailDomainsDisabled) {
		t.Fatalf("ReleasePendingZone err = %v; want ErrMailDomainsDisabled", err)
	}
	if _, err := f.service.ListMailDNSRecords(ctx, 1, 1); !errors.Is(err, ErrMailDomainsDisabled) {
		t.Fatalf("ListMailDNSRecords err = %v; want ErrMailDomainsDisabled", err)
	}
	if _, err := f.service.ConnectCloudflareDomain(ctx, 1, 1, "conn-1", "cf2.example.com", domain.MailDomainSendReceive); !errors.Is(err, ErrMailDomainsDisabled) {
		t.Fatalf("ConnectCloudflareDomain err = %v; want ErrMailDomainsDisabled", err)
	}
	if _, err := f.service.CheckMailDomain(ctx, 1, cfDom.ID); !errors.Is(err, ErrMailDomainsDisabled) {
		t.Fatalf("CheckMailDomain(cf) err = %v; want ErrMailDomainsDisabled", err)
	}
	if _, err := f.service.SetUpMailDomain(ctx, 1, cfDom.ID); !errors.Is(err, ErrMailDomainsDisabled) {
		t.Fatalf("SetUpMailDomain(cf) err = %v; want ErrMailDomainsDisabled", err)
	}
	if _, err := f.service.EnableMailDomainReceiving(ctx, 1, cfDom.ID); !errors.Is(err, ErrMailDomainsDisabled) {
		t.Fatalf("EnableMailDomainReceiving(cf) err = %v; want ErrMailDomainsDisabled", err)
	}
	// Cloudflare domain stayed verified.
	gotCF, err := f.domains.FindDomain(ctx, 1, cfDom.ID)
	if err != nil || gotCF.Status != domain.MailDomainStatusVerified {
		t.Fatalf("cf domain was mutated: %+v, %v", gotCF, err)
	}
}

func TestExternalDNSSetMailFromFailureCleansUpSESIdentity(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()
	f.ses.setMailErr = errors.New("ses mail-from failure")

	if _, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "leak.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	); err == nil {
		t.Fatal("expected error when SetMailFrom fails")
	}
	if len(f.ses.deleteCalls) != 1 || f.ses.deleteCalls[0] != "leak.test" {
		t.Fatalf("SES deleteCalls on SetMailFrom failure = %v; want [leak.test]", f.ses.deleteCalls)
	}
}

func TestExternalDNSPendingClaimDoesNotSquatCloudflareAndSupersededClaimDoesNotStarvePoll(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	// Org 1 squats victim.example.com with an unverified external_dns_ses pending claim.
	squat, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "victim.example.com", domain.MailDomainSendReceive, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("squat connect: %v", err)
	}
	// Org 2 connects victim.example.com via Cloudflare operator zone -> must NOT be blocked by unverified own-DNS claim.
	f.zones.zones["example.com"] = "cf-zone-1"
	cfDom, err := f.service.ConnectMailDomain(ctx, 2, 2, "victim.example.com", domain.MailDomainSendReceive)
	if err != nil {
		t.Fatalf("Cloudflare ConnectMailDomain blocked by unverified external_dns_ses claim: %v", err)
	}
	if cfDom.Status != domain.MailDomainStatusVerified {
		t.Fatalf("cfDom status = %s; want verified", cfDom.Status)
	}
	// Competing unverified own-DNS claim was pruned on Cloudflare verification.
	if _, err := f.domains.FindDomain(ctx, 1, squat.ID); !errors.Is(err, ErrMailDomainNotFound) {
		t.Fatalf("squat pending claim should be pruned on Cloudflare verify; err=%v", err)
	}

	// Superseded pending claim on a descendant under an already-verified ancestor must be pruned during CheckPendingZones.
	superseded := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "sub.victim.example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-superseded",
		SESRegion:         "ap-northeast-1",
		Status:            domain.MailDomainStatusPending,
		CreatedBy:         1,
	}
	if err := f.domains.CreateDomain(ctx, superseded, 10); err != nil {
		t.Fatalf("seed superseded: %v", err)
	}
	if _, err := f.service.CheckPendingZones(ctx, 20); err != nil {
		t.Fatalf("CheckPendingZones: %v", err)
	}
	if _, err := f.domains.FindDomain(ctx, 1, superseded.ID); !errors.Is(err, ErrMailDomainNotFound) {
		t.Fatalf("superseded pending claim must be removed so it cannot starve polling; err=%v", err)
	}
}

func TestExternalDNSPreviewRunsLookupsConcurrentlyAndUsesPublicDNSForMX(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	// Set a different MX on s.mxResolver vs s.publicDNS to prove PreviewMailDomain uses s.publicDNS.
	otherMX := newFakePublicDNS()
	otherMX.mx["cn.example.com"] = []*net.MX{{Host: "foreign.mx.other.net", Pref: 10}}
	f.service.mxResolver = otherMX

	f.dns.mx["cn.example.com"] = []*net.MX{{Host: "inbound-smtp.ap-northeast-1.amazonaws.com", Pref: 10}}
	f.dns.ns["example.com"] = []*net.NS{{Host: "f1g1ns1.dnspod.net"}}
	f.dns.txt["cn.example.com"] = []string{"v=spf1 include:_spf.qq.com ~all"}

	// Prove LookupCNAME and LookupNS run concurrently: LookupCNAME waits until LookupNS starts.
	nsStarted := make(chan struct{})
	f.dns.onNS = func(context.Context) {
		select {
		case <-nsStarted:
		default:
			close(nsStarted)
		}
	}
	f.dns.onCNAME = func(lookupCtx context.Context) {
		select {
		case <-nsStarted:
		case <-lookupCtx.Done():
		case <-time.After(300 * time.Millisecond):
		}
	}
	f.dns.cnameErr = context.DeadlineExceeded

	start := time.Now()
	preview, err := f.service.PreviewMailDomain(ctx, "cn.example.com")
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("PreviewMailDomain: %v", err)
	}
	if elapsed >= 250*time.Millisecond {
		t.Fatalf("PreviewMailDomain ran lookups sequentially (elapsed=%v); want concurrent", elapsed)
	}
	if preview.DetectedDNSProvider != "tencent_dnspod" ||
		preview.ExistingSPF != "v=spf1 include:_spf.qq.com ~all" ||
		preview.SuggestedCapability != domain.MailDomainSendReceive ||
		len(preview.ExistingMX) != 1 || preview.ExistingMX[0] != "inbound-smtp.ap-northeast-1.amazonaws.com" {
		t.Fatalf("preview = %+v", preview)
	}
}

func TestExternalDNSConcurrentVerifySurvivesStalePollAndExpiry(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	dom, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "race-verify.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	// Make claim >14 days old so a stale pending poll would try to expire it.
	f.domains.domains[dom.ID].CreatedAt = f.now.Add(-15 * 24 * time.Hour)

	// While CheckPendingZones is mid-lookup on the stale pending claim (seeing missing DNS),
	// a concurrent CheckMailDomain verifies the domain in the repository.
	var once sync.Once
	f.dns.onTXT = func(_ context.Context, _ string) {
		once.Do(func() {
			verified := *f.domains.domains[dom.ID]
			verified.CheckedAt = &f.now
			verified.VerifiedAt = &f.now
			if verifyErr := f.domains.VerifyDomain(ctx, &verified); verifyErr != nil {
				t.Errorf("concurrent VerifyDomain: %v", verifyErr)
			}
		})
	}

	if _, checkPendingZonesErr3 := f.service.CheckPendingZones(ctx, 20); checkPendingZonesErr3 != nil {
		t.Fatalf("CheckPendingZones: %v", checkPendingZonesErr3)
	}

	got, err := f.domains.FindDomain(ctx, 1, dom.ID)
	if err != nil {
		t.Fatalf("concurrently verified domain was deleted by stale poll expiry: %v", err)
	}
	if got.Status != domain.MailDomainStatusVerified || got.VerifiedAt == nil {
		t.Fatalf("concurrently verified domain regressed or lost verified_at: %+v", got)
	}
	if len(f.ses.deleteCalls) != 0 {
		t.Fatalf("SES identity was deleted for a concurrently verified domain: %v", f.ses.deleteCalls)
	}
}

func TestCloudflareSubdomainVerifiesWhenFlagOffAndFlagOn(t *testing.T) {
	for _, flagOn := range []bool{false, true} {
		name := "flag_off"
		if flagOn {
			name = "flag_on"
		}
		t.Run(name, func(t *testing.T) {
			f := newDomainFixture(t)
			ctx := context.Background()
			f.zones.zones["example.com"] = "cf-zone-1"
			if flagOn {
				f.service.settings.SESOwnDNSEnabled = true
				f.service.settings.SESRegion = "ap-northeast-1"
				f.service.sesIdentity = newFakeSESIdentityClient()
				f.service.publicDNS = newFakePublicDNS()
			}

			// Org 1 verifies Cloudflare domain example.com.
			org1, err := f.service.ConnectMailDomain(ctx, 1, 1, "example.com", domain.MailDomainSendOnly)
			if err != nil || org1.Status != domain.MailDomainStatusVerified {
				t.Fatalf("org1 connect example.com = %+v, %v", org1, err)
			}
			// Org 2 connects and verifies Cloudflare subdomain sub.example.com.
			org2, err := f.service.ConnectMailDomain(ctx, 2, 2, "sub.example.com", domain.MailDomainSendOnly)
			if err != nil {
				t.Fatalf("org2 connect sub.example.com: %v", err)
			}
			if org2.Status != domain.MailDomainStatusVerified {
				t.Fatalf("org2 sub.example.com status = %s (err=%s); want verified", org2.Status, org2.LastError)
			}
			checked, err := f.service.CheckMailDomain(ctx, 2, org2.ID)
			if err != nil || checked.Status != domain.MailDomainStatusVerified {
				t.Fatalf("org2 CheckMailDomain = %+v, %v", checked, err)
			}
		})
	}
}

func TestExternalDNSPendingCapIgnoresPreviouslyVerifiedPendingDomains(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()

	// Org 1 verifies 3 send_only external_dns_ses domains, then upgrades all 3 to send_receive
	// (putting all 3 temporarily in pending with VerifiedAt != nil).
	for _, name := range []string{"v1.test", "v2.test", "v3.test"} {
		dom, err := f.service.ConnectMailDomainWithMode(
			ctx, 1, 1, name, domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
		)
		if err != nil {
			t.Fatalf("connect %s: %v", name, err)
		}
		f.dns.publishFullOwnDNS(name, dom.VerificationToken, dom.SESDKIMTokens, false)
		f.ses.markVerified(name)
		if _, checkMailDomainErr6 := f.service.CheckMailDomain(ctx, 1, dom.ID); checkMailDomainErr6 != nil {
			t.Fatalf("verify %s: %v", name, checkMailDomainErr6)
		}
		upgraded, err := f.service.EnableMailDomainReceiving(ctx, 1, dom.ID)
		if err != nil || upgraded.Status != domain.MailDomainStatusPending || upgraded.VerifiedAt == nil {
			t.Fatalf("upgrade %s = %+v, %v", name, upgraded, err)
		}
	}

	// Connecting a new 4th domain must succeed because the org has 0 never-verified pending claims.
	fourth, err := f.service.ConnectMailDomainWithMode(
		ctx, 1, 1, "v4.test", domain.MailDomainSendOnly, domain.MailDomainDNSModeExternalDNSSES,
	)
	if err != nil {
		t.Fatalf("connect 4th domain while 3 previously-verified domains are pending: %v", err)
	}
	if fourth.Name != "v4.test" {
		t.Fatalf("fourth = %+v", fourth)
	}
}

func TestConnectMailDomainPortUsesOwnDNSOnAnSESOnlyInstance(t *testing.T) {
	f := newExternalDNSFixture(t)
	ctx := context.Background()
	f.service.settings.CustomDomainsEnabled = false
	f.service.zones = nil
	f.service.domainProvider = nil

	created, err := f.service.ConnectMailDomainPort(ctx, 1, 1, "acme.example.com", domain.MailDomainSendOnly)
	if err != nil {
		t.Fatalf("ConnectMailDomainPort: %v", err)
	}
	if created.DNSMode != domain.MailDomainDNSModeExternalDNSSES || created.Capability != domain.MailDomainSendOnly {
		t.Fatalf("created = %+v; want an own-DNS send-only domain", created)
	}
}

func TestConnectMailDomainPortKeepsCloudflareWhenTheInstanceHasZones(t *testing.T) {
	f := newExternalDNSFixture(t)
	if mode := f.service.defaultDNSMode(); mode != "" {
		t.Fatalf("defaultDNSMode = %q; want the Cloudflare flow while Cloudflare domains are on", mode)
	}
}
