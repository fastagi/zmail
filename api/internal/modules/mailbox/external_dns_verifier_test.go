package mailbox

import (
	"context"
	"net"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
)

type fakePublicDNSResolver struct {
	mu       sync.RWMutex
	txt      map[string][]string
	txtErr   map[string]error
	mx       map[string][]*net.MX
	mxErr    map[string]error
	cname    map[string]string
	cnameErr map[string]error
	ns       map[string][]*net.NS
	nsErr    map[string]error
}

var _ mailtransport.PublicDNSResolver = (*fakePublicDNSResolver)(nil)

func newFakePublicDNSResolver() *fakePublicDNSResolver {
	return &fakePublicDNSResolver{
		txt:      make(map[string][]string),
		txtErr:   make(map[string]error),
		mx:       make(map[string][]*net.MX),
		mxErr:    make(map[string]error),
		cname:    make(map[string]string),
		cnameErr: make(map[string]error),
		ns:       make(map[string][]*net.NS),
		nsErr:    make(map[string]error),
	}
}

func dnsNotFoundErr(name string) error {
	return &net.DNSError{Err: "no such host", Name: name, IsNotFound: true}
}

func normalizeFakeKey(name string) string {
	return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(name)), ".")
}

func (f *fakePublicDNSResolver) LookupTXT(_ context.Context, name string) ([]string, error) {
	f.mu.RLock()
	defer f.mu.RUnlock()
	key := normalizeFakeKey(name)
	if err, ok := f.txtErr[key]; ok {
		return nil, err
	}
	records, ok := f.txt[key]
	if !ok {
		return nil, dnsNotFoundErr(name)
	}
	return append([]string(nil), records...), nil
}

func (f *fakePublicDNSResolver) LookupMX(_ context.Context, name string) ([]*net.MX, error) {
	f.mu.RLock()
	defer f.mu.RUnlock()
	key := normalizeFakeKey(name)
	if err, ok := f.mxErr[key]; ok {
		return nil, err
	}
	records, ok := f.mx[key]
	if !ok {
		return nil, dnsNotFoundErr(name)
	}
	out := make([]*net.MX, 0, len(records))
	for _, rec := range records {
		if rec == nil {
			out = append(out, nil)
			continue
		}
		cp := *rec
		out = append(out, &cp)
	}
	return out, nil
}

func (f *fakePublicDNSResolver) LookupCNAME(_ context.Context, name string) (string, error) {
	f.mu.RLock()
	defer f.mu.RUnlock()
	key := normalizeFakeKey(name)
	if err, ok := f.cnameErr[key]; ok {
		return "", err
	}
	target, ok := f.cname[key]
	if !ok {
		return "", dnsNotFoundErr(name)
	}
	return target, nil
}

func (f *fakePublicDNSResolver) LookupNS(_ context.Context, name string) ([]*net.NS, error) {
	f.mu.RLock()
	defer f.mu.RUnlock()
	key := normalizeFakeKey(name)
	if err, ok := f.nsErr[key]; ok {
		return nil, err
	}
	records, ok := f.ns[key]
	if !ok {
		return nil, dnsNotFoundErr(name)
	}
	out := make([]*net.NS, 0, len(records))
	for _, rec := range records {
		if rec == nil {
			out = append(out, nil)
			continue
		}
		cp := *rec
		out = append(out, &cp)
	}
	return out, nil
}

func newPassingFixture(domainName, region, token string, tokens []string) (*fakePublicDNSResolver, *mailtransport.SESDomainIdentity) {
	resolver := newFakePublicDNSResolver()
	resolver.txt[externalDNSVerifyPrefix+domainName] = []string{externalDNSVerifyTag + token}
	resolver.mx[domainName] = []*net.MX{{Host: sesInboundMXHost(region) + ".", Pref: 10}}
	for _, tok := range tokens {
		resolver.cname[tok+"._domainkey."+domainName] = tok + ".dkim.amazonses.com."
	}
	bounce := sesMailFromDomain(domainName)
	resolver.mx[bounce] = []*net.MX{{Host: sesFeedbackMXHost(region) + ".", Pref: 10}}
	resolver.txt[bounce] = []string{externalDNSAmazonSPF}
	resolver.txt[domainName] = []string{externalDNSAmazonSPF}
	resolver.txt["_dmarc."+domainName] = []string{"v=DMARC1; p=none;"}

	identity := &mailtransport.SESDomainIdentity{
		Domain:                   domainName,
		DKIMTokens:               append([]string(nil), tokens...),
		DKIMStatus:               "SUCCESS",
		VerifiedForSendingStatus: true,
		MailFromDomain:           bounce,
		MailFromDomainStatus:     "SUCCESS",
	}
	return resolver, identity
}

func TestRelativeDNSName(t *testing.T) {
	tests := []struct {
		name string
		fqdn string
		apex string
		want string
	}{
		{name: "apex exact", fqdn: "example.com", apex: "example.com", want: "@"},
		{name: "apex trailing dot and uppercase", fqdn: "EXAMPLE.COM.", apex: "Example.Com.", want: "@"},
		{name: "verify under apex", fqdn: "_zmail-verify.example.com", apex: "example.com", want: "_zmail-verify"},
		{name: "subdomain host", fqdn: "mail.example.com", apex: "example.com", want: "mail"},
		{name: "verify under subdomain", fqdn: "_zmail-verify.mail.example.com", apex: "example.com", want: "_zmail-verify.mail"},
		{name: "dkim under subdomain", fqdn: "tok1._domainkey.mail.example.com", apex: "example.com", want: "tok1._domainkey.mail"},
		{name: "multi-part public suffix subdomain", fqdn: "a.example.com.cn", apex: "example.com.cn", want: "a"},
		{name: "bounce under multi-part public suffix", fqdn: "zmail-bounce.a.example.com.cn", apex: "example.com.cn", want: "zmail-bounce.a"},
		{name: "dmarc under multi-part public suffix", fqdn: "_dmarc.a.example.com.cn", apex: "example.com.cn", want: "_dmarc.a"},
		{name: "unrelated domain unchanged", fqdn: "other.org.", apex: "example.com", want: "other.org"},
		{name: "suffix boundary respected", fqdn: "notexample.com", apex: "example.com", want: "notexample.com"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, relativeDNSName(tc.fqdn, tc.apex))
		})
	}
}

func TestMergeSPFRecord(t *testing.T) {
	tests := []struct {
		name     string
		existing string
		include  string
		want     string
	}{
		{
			name:     "insert before softfail all",
			existing: "v=spf1 include:_spf.google.com ~all",
			include:  externalDNSAmazonInclude,
			want:     "v=spf1 include:_spf.google.com include:amazonses.com ~all",
		},
		{
			name:     "insert before hardfail all preserving case",
			existing: "v=spf1 include:_spf.google.com -ALL",
			include:  externalDNSAmazonInclude,
			want:     "v=spf1 include:_spf.google.com include:amazonses.com -ALL",
		},
		{
			name:     "insert before neutral all",
			existing: "v=spf1 ip4:192.0.2.1 ?all",
			include:  externalDNSAmazonInclude,
			want:     "v=spf1 ip4:192.0.2.1 include:amazonses.com ?all",
		},
		{
			name:     "insert before pass all",
			existing: "v=spf1 +all",
			include:  externalDNSAmazonInclude,
			want:     "v=spf1 include:amazonses.com +all",
		},
		{
			name:     "insert before bare all",
			existing: "v=spf1 mx all",
			include:  externalDNSAmazonInclude,
			want:     "v=spf1 mx include:amazonses.com all",
		},
		{
			name:     "append when no all mechanism exists",
			existing: "v=spf1 include:_spf.google.com",
			include:  externalDNSAmazonInclude,
			want:     "v=spf1 include:_spf.google.com include:amazonses.com",
		},
		{
			name:     "idempotent when include already present",
			existing: "v=spf1 include:_spf.google.com include:amazonses.com ~all",
			include:  externalDNSAmazonInclude,
			want:     "v=spf1 include:_spf.google.com include:amazonses.com ~all",
		},
		{
			name:     "normalizes quoted chunked TXT before merge",
			existing: `"v=spf1 include:_spf.google.com" " ~all"`,
			include:  externalDNSAmazonInclude,
			want:     "v=spf1 include:_spf.google.com include:amazonses.com ~all",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, mergeSPFRecord(tc.existing, tc.include))
		})
	}
}

func TestDetectDNSProvider(t *testing.T) {
	tests := []struct {
		name  string
		hosts []string
		want  string
	}{
		{name: "alibaba alidns subdomain", hosts: []string{"dns1.alidns.com.", "dns2.alidns.com."}, want: "alibaba_cloud"},
		{name: "alibaba hichina subdomain", hosts: []string{"DNS1.HICHINA.COM."}, want: "alibaba_cloud"},
		{name: "alibaba exact", hosts: []string{"alidns.com"}, want: "alibaba_cloud"},
		{name: "tencent dnspod", hosts: []string{"f1g1ns1.dnspod.net."}, want: "tencent_dnspod"},
		{name: "huawei cloud", hosts: []string{"ns1.hwclouddns.com"}, want: "huawei_cloud"},
		{name: "huawei cloud current", hosts: []string{"ns1.huaweicloud-dns.cn."}, want: "huawei_cloud"},
		{name: "huawei cloud legacy", hosts: []string{"ns2.hwclouds-dns.net"}, want: "huawei_cloud"},
		{name: "dnspod free", hosts: []string{"a.dnsv5.com."}, want: "tencent_dnspod"},
		{name: "west cn", hosts: []string{"ns1.myhostadmin.net."}, want: "west_cn"},
		{name: "lookalike suffix", hosts: []string{"ns1.notmyhostadmin.net"}, want: ""},
		{name: "godaddy", hosts: []string{"ns01.domaincontrol.com."}, want: "godaddy"},
		{name: "namecheap", hosts: []string{"dns1.registrar-servers.com"}, want: "namecheap"},
		{name: "cloudflare", hosts: []string{"alice.ns.cloudflare.com."}, want: "cloudflare"},
		{name: "unknown provider", hosts: []string{"ns1.example-dns.org."}, want: ""},
		{name: "empty list", hosts: nil, want: ""},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, detectDNSProvider(tc.hosts))
		})
	}
}

func TestExternalDNS_FullMatricesSendReceiveAndSendOnly(t *testing.T) {
	tokens := []string{"tok1", "tok2", "tok3"}
	resolver, identity := newPassingFixture("example.com", "us-east-1", "secret-token-123", tokens)

	t.Run("send_receive returns 9 deterministic records all ok", func(t *testing.T) {
		mailDomain := &domain.MailDomain{
			Name:              "example.com",
			Capability:        domain.MailDomainSendReceive,
			VerificationToken: "secret-token-123",
			SESRegion:         "us-east-1",
			SESDKIMTokens:     tokens,
		}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.True(t, eval.VerificationOK)
		require.True(t, eval.AllRecordsOK)
		require.False(t, eval.ProviderPropagating)
		require.Len(t, eval.Records, 9)

		expected := []domain.MailDomainRecord{
			{
				Purpose:      domain.MailDomainRecordPurposeVerification,
				Type:         "TXT",
				Name:         "_zmail-verify.example.com",
				RelativeName: "_zmail-verify",
				Content:      "zmail-verify=secret-token-123",
				Status:       domain.MailDomainRecordOK,
			},
			{
				Purpose:      domain.MailDomainRecordReceiving,
				Type:         "MX",
				Name:         "example.com",
				RelativeName: "@",
				Content:      "inbound-smtp.us-east-1.amazonaws.com",
				Priority:     10,
				Status:       domain.MailDomainRecordOK,
			},
			{
				Purpose:      domain.MailDomainRecordSending,
				Type:         "CNAME",
				Name:         "tok1._domainkey.example.com",
				RelativeName: "tok1._domainkey",
				Content:      "tok1.dkim.amazonses.com",
				Status:       domain.MailDomainRecordOK,
			},
			{
				Purpose:      domain.MailDomainRecordSending,
				Type:         "CNAME",
				Name:         "tok2._domainkey.example.com",
				RelativeName: "tok2._domainkey",
				Content:      "tok2.dkim.amazonses.com",
				Status:       domain.MailDomainRecordOK,
			},
			{
				Purpose:      domain.MailDomainRecordSending,
				Type:         "CNAME",
				Name:         "tok3._domainkey.example.com",
				RelativeName: "tok3._domainkey",
				Content:      "tok3.dkim.amazonses.com",
				Status:       domain.MailDomainRecordOK,
			},
			{
				Purpose:      domain.MailDomainRecordSending,
				Type:         "MX",
				Name:         "zmail-bounce.example.com",
				RelativeName: "zmail-bounce",
				Content:      "feedback-smtp.us-east-1.amazonaws.com",
				Priority:     10,
				Status:       domain.MailDomainRecordOK,
			},
			{
				Purpose:      domain.MailDomainRecordSending,
				Type:         "TXT",
				Name:         "zmail-bounce.example.com",
				RelativeName: "zmail-bounce",
				Content:      externalDNSAmazonSPF,
				Status:       domain.MailDomainRecordOK,
			},
			{
				Purpose:      domain.MailDomainRecordSending,
				Type:         "TXT",
				Name:         "example.com",
				RelativeName: "@",
				Content:      externalDNSAmazonSPF,
				Status:       domain.MailDomainRecordOK,
			},
			{
				Purpose:      domain.MailDomainRecordDMARC,
				Type:         "TXT",
				Name:         "_dmarc.example.com",
				RelativeName: "_dmarc",
				Content:      "v=DMARC1; p=none;",
				Status:       domain.MailDomainRecordOK,
			},
		}
		require.Equal(t, expected, eval.Records)
	})

	t.Run("send_only returns 8 records omitting receiving MX", func(t *testing.T) {
		// Even with a foreign root MX present, send_only omits receiving MX and passes.
		sendOnlyResolver, sendOnlyIdentity := newPassingFixture("example.com", "us-east-1", "secret-token-123", tokens)
		sendOnlyResolver.mx["example.com"] = []*net.MX{{Host: "aspmx.l.google.com.", Pref: 1}}

		mailDomain := &domain.MailDomain{
			Name:              "example.com",
			Capability:        domain.MailDomainSendOnly,
			VerificationToken: "secret-token-123",
			SESRegion:         "us-east-1",
			SESDKIMTokens:     tokens,
		}

		eval, err := evaluateExternalDNS(context.Background(), sendOnlyResolver, mailDomain, "example.com", sendOnlyIdentity)
		require.NoError(t, err)
		require.True(t, eval.VerificationOK)
		require.True(t, eval.AllRecordsOK)
		require.False(t, eval.ProviderPropagating)
		require.Len(t, eval.Records, 8)
		for _, rec := range eval.Records {
			require.NotEqual(t, domain.MailDomainRecordReceiving, rec.Purpose)
			require.Equal(t, domain.MailDomainRecordOK, rec.Status)
		}
	})

	t.Run("subdomain relative names under multi-part apex", func(t *testing.T) {
		subResolver, subIdentity := newPassingFixture("a.example.com.cn", "ap-southeast-1", "tok-cn", tokens)
		mailDomain := &domain.MailDomain{
			Name:              "a.example.com.cn",
			Capability:        domain.MailDomainSendReceive,
			VerificationToken: "tok-cn",
			SESRegion:         "ap-southeast-1",
			SESDKIMTokens:     tokens,
		}

		eval, err := evaluateExternalDNS(context.Background(), subResolver, mailDomain, "example.com.cn", subIdentity)
		require.NoError(t, err)
		require.True(t, eval.AllRecordsOK)
		require.Equal(t, "_zmail-verify.a", eval.Records[0].RelativeName)
		require.Equal(t, "a", eval.Records[1].RelativeName)
		require.Equal(t, "tok1._domainkey.a", eval.Records[2].RelativeName)
		require.Equal(t, "zmail-bounce.a", eval.Records[5].RelativeName)
		require.Equal(t, "zmail-bounce.a", eval.Records[6].RelativeName)
		require.Equal(t, "a", eval.Records[7].RelativeName)
		require.Equal(t, "_dmarc.a", eval.Records[8].RelativeName)
	})
}

func TestExternalDNS_VerifyOwnershipToken(t *testing.T) {
	t.Run("exact match", func(t *testing.T) {
		resolver := newFakePublicDNSResolver()
		resolver.txt["_zmail-verify.example.com"] = []string{
			"unrelated=value",
			`"zmail-verify=abc123"`,
		}
		rec, err := verifyOwnershipToken(context.Background(), resolver, "example.com", "example.com", "abc123")
		require.NoError(t, err)
		require.Equal(t, domain.MailDomainRecordOK, rec.Status)
		require.Empty(t, rec.Found)
		require.Equal(t, "_zmail-verify", rec.RelativeName)
	})

	t.Run("missing when NXDOMAIN", func(t *testing.T) {
		resolver := newFakePublicDNSResolver()
		rec, err := verifyOwnershipToken(context.Background(), resolver, "example.com", "example.com", "abc123")
		require.NoError(t, err)
		require.Equal(t, domain.MailDomainRecordMissing, rec.Status)
		require.Empty(t, rec.Found)
	})

	t.Run("unrelated TXT ignored as missing", func(t *testing.T) {
		resolver := newFakePublicDNSResolver()
		resolver.txt["_zmail-verify.example.com"] = []string{"google-site-verification=xyz", "other-token"}
		rec, err := verifyOwnershipToken(context.Background(), resolver, "example.com", "example.com", "abc123")
		require.NoError(t, err)
		require.Equal(t, domain.MailDomainRecordMissing, rec.Status)
		require.Empty(t, rec.Found)
	})

	t.Run("different zmail-verify token reports conflict with Found", func(t *testing.T) {
		resolver := newFakePublicDNSResolver()
		resolver.txt["_zmail-verify.example.com"] = []string{
			"unrelated=1",
			"zmail-verify=other-org-token",
			"zmail-verify=second-other-token",
		}
		rec, err := verifyOwnershipToken(context.Background(), resolver, "example.com", "example.com", "abc123")
		require.NoError(t, err)
		require.Equal(t, domain.MailDomainRecordConflict, rec.Status)
		require.Equal(t, "zmail-verify=other-org-token", rec.Found)
	})

	t.Run("empty expected token never verifies", func(t *testing.T) {
		resolver := newFakePublicDNSResolver()
		resolver.txt["_zmail-verify.example.com"] = []string{"zmail-verify="}
		rec, err := verifyOwnershipToken(context.Background(), resolver, "example.com", "example.com", "")
		require.NoError(t, err)
		require.Equal(t, domain.MailDomainRecordConflict, rec.Status)
		require.Equal(t, "zmail-verify=", rec.Found)
	})
}

func TestExternalDNS_ReceivingMXConflictsAndNullMX(t *testing.T) {
	tokens := []string{"tok1", "tok2", "tok3"}
	mailDomain := &domain.MailDomain{
		Name:              "example.com",
		Capability:        domain.MailDomainSendReceive,
		VerificationToken: "tok",
		SESRegion:         "us-east-1",
		SESDKIMTokens:     tokens,
	}

	t.Run("foreign MX only reports conflict", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.mx["example.com"] = []*net.MX{{Host: "aspmx.l.google.com.", Pref: 1}}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordConflict, eval.Records[1].Status)
		require.Equal(t, "aspmx.l.google.com", eval.Records[1].Found)
	})

	t.Run("foreign MX alongside SES MX reports conflict", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.mx["example.com"] = []*net.MX{
			{Host: "inbound-smtp.us-east-1.amazonaws.com.", Pref: 10},
			{Host: "mail.foreign.example.", Pref: 20},
		}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordConflict, eval.Records[1].Status)
		require.Equal(t, "mail.foreign.example", eval.Records[1].Found)
	})

	t.Run("null MX alone is ignored and treated as missing", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.mx["example.com"] = []*net.MX{{Host: ".", Pref: 0}}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordMissing, eval.Records[1].Status)
		require.Empty(t, eval.Records[1].Found)
	})

	t.Run("null MX alongside expected SES MX is ignored and treated as ok", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.mx["example.com"] = []*net.MX{
			{Host: ".", Pref: 0},
			{Host: "inbound-smtp.us-east-1.amazonaws.com.", Pref: 10},
		}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.True(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordOK, eval.Records[1].Status)
	})
}

func TestExternalDNS_EasyDKIMCNAMEStates(t *testing.T) {
	tokens := []string{"tok1", "tok2", "tok3"}
	mailDomain := &domain.MailDomain{
		Name:              "example.com",
		Capability:        domain.MailDomainSendOnly,
		VerificationToken: "tok",
		SESRegion:         "us-east-1",
		SESDKIMTokens:     tokens,
	}

	t.Run("DNS match with SES PENDING marks missing and ProviderPropagating", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		identity.DKIMStatus = "PENDING"
		identity.VerifiedForSendingStatus = false

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.True(t, eval.VerificationOK)
		require.False(t, eval.AllRecordsOK)
		require.True(t, eval.ProviderPropagating)
		for _, idx := range []int{1, 2, 3} {
			require.Equal(t, domain.MailDomainRecordMissing, eval.Records[idx].Status)
			require.Empty(t, eval.Records[idx].Found)
		}
	})

	t.Run("wrong CNAME target marks conflict with Found", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.cname["tok2._domainkey.example.com"] = "wrong.dkim.otherprovider.net."

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordOK, eval.Records[1].Status)
		require.Equal(t, domain.MailDomainRecordConflict, eval.Records[2].Status)
		require.Equal(t, "wrong.dkim.otherprovider.net", eval.Records[2].Found)
		require.Equal(t, domain.MailDomainRecordOK, eval.Records[3].Status)
	})

	t.Run("CNAME returning self name is treated as missing", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.cname["tok1._domainkey.example.com"] = "tok1._domainkey.example.com."

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordMissing, eval.Records[1].Status)
		require.Empty(t, eval.Records[1].Found)
	})
}

func TestExternalDNS_CustomMailFromStates(t *testing.T) {
	tokens := []string{"tok1", "tok2", "tok3"}
	mailDomain := &domain.MailDomain{
		Name:              "example.com",
		Capability:        domain.MailDomainSendOnly,
		VerificationToken: "tok",
		SESRegion:         "us-east-1",
		SESDKIMTokens:     tokens,
	}

	t.Run("MX and SPF match with SES MailFrom PENDING marks missing and ProviderPropagating", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		identity.MailFromDomainStatus = "PENDING"

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.True(t, eval.ProviderPropagating)
		// In send_only with 3 DKIM tokens: [0]=verify, [1..3]=dkim, [4]=mailFromMX, [5]=mailFromSPF, [6]=rootSPF, [7]=dmarc
		require.Equal(t, domain.MailDomainRecordMissing, eval.Records[4].Status)
		require.Equal(t, domain.MailDomainRecordMissing, eval.Records[5].Status)
		require.Equal(t, domain.MailDomainRecordOK, eval.Records[6].Status)
		require.Equal(t, domain.MailDomainRecordOK, eval.Records[7].Status)
	})

	t.Run("MAIL FROM SPF without amazonses reports conflict with merged recommendation", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.txt["zmail-bounce.example.com"] = []string{"v=spf1 include:_spf.other.com ~all"}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordConflict, eval.Records[5].Status)
		require.Equal(t, "v=spf1 include:_spf.other.com ~all", eval.Records[5].Found)
		require.Equal(t, "v=spf1 include:_spf.other.com include:amazonses.com ~all", eval.Records[5].Content)
	})
}

func TestExternalDNS_RootSPFAndDMARC(t *testing.T) {
	tokens := []string{"tok1", "tok2", "tok3"}
	mailDomain := &domain.MailDomain{
		Name:              "example.com",
		Capability:        domain.MailDomainSendOnly,
		VerificationToken: "tok",
		SESRegion:         "us-east-1",
		SESDKIMTokens:     tokens,
	}

	t.Run("root SPF missing", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		delete(resolver.txt, "example.com")

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordMissing, eval.Records[6].Status)
		require.Equal(t, externalDNSAmazonSPF, eval.Records[6].Content)
	})

	t.Run("root SPF with amazonses alongside other includes is ok", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.txt["example.com"] = []string{"v=spf1 include:_spf.google.com include:amazonses.com ~all"}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.True(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordOK, eval.Records[6].Status)
	})

	t.Run("root SPF without amazonses reports conflict with merged content", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.txt["example.com"] = []string{"v=spf1 include:_spf.google.com ~all"}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordConflict, eval.Records[6].Status)
		require.Equal(t, "v=spf1 include:_spf.google.com ~all", eval.Records[6].Found)
		require.Equal(t, "v=spf1 include:_spf.google.com include:amazonses.com ~all", eval.Records[6].Content)
	})

	t.Run("multiple root SPF records report RFC 7208 conflict", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.txt["example.com"] = []string{
			"v=spf1 include:_spf.google.com ~all",
			"v=spf1 include:amazonses.com ~all",
		}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordConflict, eval.Records[6].Status)
		require.Equal(t, "v=spf1 include:_spf.google.com ~all; v=spf1 include:amazonses.com ~all", eval.Records[6].Found)
	})

	t.Run("DMARC missing", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		delete(resolver.txt, "_dmarc.example.com")

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordMissing, eval.Records[7].Status)
		require.Equal(t, externalDNSDefaultDMARC, eval.Records[7].Content)
	})

	t.Run("DMARC reject policy is ok and echoes existing policy", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.txt["_dmarc.example.com"] = []string{"v=DMARC1; p=reject;"}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.True(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordOK, eval.Records[7].Status)
		require.Equal(t, "v=DMARC1; p=reject;", eval.Records[7].Content)
	})

	t.Run("multiple DMARC records report RFC 7489 conflict", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.txt["_dmarc.example.com"] = []string{
			"v=DMARC1; p=none;",
			"v=DMARC1; p=reject;",
		}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.AllRecordsOK)
		require.Equal(t, domain.MailDomainRecordConflict, eval.Records[7].Status)
		require.Equal(t, "v=DMARC1; p=none;; v=DMARC1; p=reject;", eval.Records[7].Found)
	})
}

func TestExternalDNS_LookupErrorsVsNotFound(t *testing.T) {
	tokens := []string{"tok1", "tok2", "tok3"}
	mailDomain := &domain.MailDomain{
		Name:              "example.com",
		Capability:        domain.MailDomainSendReceive,
		VerificationToken: "tok",
		SESRegion:         "us-east-1",
		SESDKIMTokens:     tokens,
	}

	t.Run("timeout surfaces error mapped to domain.provider_unavailable", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.txtErr["_zmail-verify.example.com"] = context.DeadlineExceeded

		_, err := verifyOwnershipToken(context.Background(), resolver, "example.com", "example.com", "tok")
		require.Error(t, err)
		require.Equal(t, DomainErrorProviderUnavailable, domainSetupErrorCode(err))

		_, err = evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.Error(t, err)
		require.Equal(t, DomainErrorProviderUnavailable, domainSetupErrorCode(err))
	})

	t.Run("non-notfound net.DNSError on MX maps to domain.provider_unavailable", func(t *testing.T) {
		resolver, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)
		resolver.mxErr["example.com"] = &net.DNSError{Err: "server misbehaving", Name: "example.com", IsTemporary: true}

		_, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.Error(t, err)
		require.Equal(t, DomainErrorProviderUnavailable, domainSetupErrorCode(err))
	})

	t.Run("all NXDOMAIN maps cleanly to missing without error", func(t *testing.T) {
		resolver := newFakePublicDNSResolver()
		_, identity := newPassingFixture("example.com", "us-east-1", "tok", tokens)

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", identity)
		require.NoError(t, err)
		require.False(t, eval.VerificationOK)
		require.False(t, eval.AllRecordsOK)
		require.False(t, eval.ProviderPropagating)
		require.Len(t, eval.Records, 9)
		for _, rec := range eval.Records {
			require.Equal(t, domain.MailDomainRecordMissing, rec.Status)
		}
	})
}

func TestExternalDNS_StageOneOnlyMode(t *testing.T) {
	mailDomain := &domain.MailDomain{
		Name:              "example.com",
		Capability:        domain.MailDomainSendReceive,
		VerificationToken: "stage1-tok",
		SESRegion:         "us-east-1",
		SESDKIMTokens:     nil,
	}

	t.Run("token ok still keeps AllRecordsOK false", func(t *testing.T) {
		resolver := newFakePublicDNSResolver()
		resolver.txt["_zmail-verify.example.com"] = []string{"zmail-verify=stage1-tok"}

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", nil)
		require.NoError(t, err)
		require.True(t, eval.VerificationOK)
		require.False(t, eval.AllRecordsOK)
		require.False(t, eval.ProviderPropagating)
		require.Len(t, eval.Records, 1)
		require.Equal(t, domain.MailDomainRecordPurposeVerification, eval.Records[0].Purpose)
		require.Equal(t, domain.MailDomainRecordOK, eval.Records[0].Status)
	})

	t.Run("token missing returns single missing record", func(t *testing.T) {
		resolver := newFakePublicDNSResolver()

		eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", nil)
		require.NoError(t, err)
		require.False(t, eval.VerificationOK)
		require.False(t, eval.AllRecordsOK)
		require.Len(t, eval.Records, 1)
		require.Equal(t, domain.MailDomainRecordMissing, eval.Records[0].Status)
	})
}

func TestExternalDNS_SingleQuoteTXTDoesNotPanic(t *testing.T) {
	resolver := newFakePublicDNSResolver()
	resolver.txt["_zmail-verify.example.com"] = []string{`"`}
	resolver.txt["example.com"] = []string{`"`}
	resolver.txt["zmail-bounce.example.com"] = []string{`"`}
	resolver.txt["_dmarc.example.com"] = []string{`"`}

	mailDomain := &domain.MailDomain{
		Name:              "example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		Capability:        domain.MailDomainSendOnly,
		VerificationToken: "tok-safe",
		SESRegion:         "ap-northeast-1",
		SESDKIMTokens:     []string{"tok1", "tok2", "tok3"},
	}

	eval, err := evaluateExternalDNS(context.Background(), resolver, mailDomain, "example.com", nil)
	require.NoError(t, err)
	require.False(t, eval.VerificationOK)
	require.False(t, eval.AllRecordsOK)
}
