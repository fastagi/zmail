package mailbox

import (
	"context"
	"crypto/subtle"
	"errors"
	"net"
	"strings"
	"sync/atomic"

	"golang.org/x/sync/errgroup"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
)

const (
	externalDNSVerifyPrefix  = "_zmail-verify."
	externalDNSVerifyTag     = "zmail-verify="
	externalDNSBouncePrefix  = "zmail-bounce."
	externalDNSAmazonSPF     = "v=spf1 include:amazonses.com ~all"
	externalDNSAmazonInclude = "include:amazonses.com"
	externalDNSDefaultDMARC  = "v=DMARC1; p=none;"
	externalDNSMXPriority    = 10

	externalDNSLookupConcurrency = 8
)

type externalDNSEvaluation struct {
	Records             []domain.MailDomainRecord
	VerificationOK      bool
	AllRecordsOK        bool
	ProviderPropagating bool
}

func sesInboundMXHost(region string) string {
	region = strings.ToLower(strings.TrimSpace(region))
	if region == "" {
		return ""
	}
	return "inbound-smtp." + region + ".amazonaws.com"
}

func sesFeedbackMXHost(region string) string {
	region = strings.ToLower(strings.TrimSpace(region))
	if region == "" {
		return ""
	}
	return "feedback-smtp." + region + ".amazonaws.com"
}

func sesMailFromDomain(domainName string) string {
	return externalDNSBouncePrefix + strings.ToLower(strings.TrimSuffix(strings.TrimSpace(domainName), "."))
}

func relativeDNSName(fqdn, apex string) string {
	fqdn = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(fqdn)), ".")
	apex = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(apex)), ".")
	if apex == "" {
		return fqdn
	}
	if fqdn == apex {
		return "@"
	}
	if strings.HasSuffix(fqdn, "."+apex) {
		return strings.TrimSuffix(fqdn, "."+apex)
	}
	return fqdn
}

func mergeSPFRecord(existing, includeMechanism string) string {
	norm := normalizeRecordContent("TXT", existing)
	includeMechanism = strings.TrimSpace(includeMechanism)
	if includeMechanism == "" {
		return norm
	}
	if spfIncludes(norm, "v=spf1 "+includeMechanism) {
		return norm
	}
	fields := strings.Fields(norm)
	insertIdx := -1
	for i := len(fields) - 1; i >= 0; i-- {
		if isSPFAllMechanism(fields[i]) {
			insertIdx = i
			break
		}
	}
	if insertIdx < 0 {
		return strings.Join(append(fields, includeMechanism), " ")
	}
	merged := make([]string, 0, len(fields)+1)
	merged = append(merged, fields[:insertIdx]...)
	merged = append(merged, includeMechanism)
	merged = append(merged, fields[insertIdx:]...)
	return strings.Join(merged, " ")
}

func isSPFAllMechanism(term string) bool {
	switch strings.ToLower(term) {
	case "all", "~all", "-all", "?all", "+all":
		return true
	default:
		return false
	}
}

func detectDNSProvider(nsHosts []string) string {
	for _, raw := range nsHosts {
		host := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(raw)), ".")
		if host == "" {
			continue
		}
		switch {
		case dnsHostMatches(host, "alidns.com"), dnsHostMatches(host, "hichina.com"):
			return "alibaba_cloud"
		case dnsHostMatches(host, "dnspod.net"), dnsHostMatches(host, "dnspod.com"),
			dnsHostMatches(host, "dnsv2.com"), dnsHostMatches(host, "dnsv3.com"),
			dnsHostMatches(host, "dnsv4.com"), dnsHostMatches(host, "dnsv5.com"):
			return "tencent_dnspod"
		case dnsHostMatches(host, "hwclouddns.com"), dnsHostMatches(host, "huaweicloud-dns.com"),
			dnsHostMatches(host, "huaweicloud-dns.cn"), dnsHostMatches(host, "huaweicloud-dns.net"),
			dnsHostMatches(host, "huaweicloud-dns.org"), dnsHostMatches(host, "hwclouds-dns.com"),
			dnsHostMatches(host, "hwclouds-dns.net"):
			return "huawei_cloud"
		case dnsHostMatches(host, "myhostadmin.net"):
			return "west_cn"
		case dnsHostMatches(host, "domaincontrol.com"):
			return "godaddy"
		case dnsHostMatches(host, "registrar-servers.com"):
			return "namecheap"
		case dnsHostMatches(host, "ns.cloudflare.com"):
			return "cloudflare"
		}
	}
	return ""
}

func dnsHostMatches(host, suffix string) bool {
	return host == suffix || strings.HasSuffix(host, "."+suffix)
}

func isDNSNotFound(err error) bool {
	var dnsErr *net.DNSError
	return errors.As(err, &dnsErr) && dnsErr.IsNotFound
}

func verifyOwnershipToken(
	ctx context.Context,
	resolver mailtransport.PublicDNSResolver,
	domainName, apex, token string,
) (domain.MailDomainRecord, error) {
	domainName = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(domainName)), ".")
	name := externalDNSVerifyPrefix + domainName
	want := externalDNSVerifyTag + token
	rec := domain.MailDomainRecord{
		Purpose:      domain.MailDomainRecordPurposeVerification,
		Type:         "TXT",
		Name:         name,
		RelativeName: relativeDNSName(name, apex),
		Content:      want,
		Status:       domain.MailDomainRecordMissing,
	}
	if resolver == nil {
		return rec, mailtransport.ErrNotConfigured
	}
	records, err := resolver.LookupTXT(ctx, name)
	if err != nil {
		if isDNSNotFound(err) {
			return rec, nil
		}
		return rec, err
	}
	firstConflict := ""
	for _, raw := range records {
		have := normalizeRecordContent("TXT", raw)
		if token != "" && subtle.ConstantTimeCompare([]byte(have), []byte(want)) == 1 {
			rec.Status = domain.MailDomainRecordOK
			rec.Found = ""
			return rec, nil
		}
		if firstConflict == "" && strings.HasPrefix(strings.ToLower(have), externalDNSVerifyTag) {
			firstConflict = have
		}
	}
	if firstConflict != "" {
		rec.Status = domain.MailDomainRecordConflict
		rec.Found = firstConflict
	}
	return rec, nil
}

func evaluateExternalDNS(
	ctx context.Context,
	resolver mailtransport.PublicDNSResolver,
	mailDomain *domain.MailDomain,
	apex string,
	sesIdentity *mailtransport.SESDomainIdentity,
) (externalDNSEvaluation, error) {
	if resolver == nil {
		return externalDNSEvaluation{}, mailtransport.ErrNotConfigured
	}
	domainName := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(mailDomain.Name)), ".")
	if len(mailDomain.SESDKIMTokens) == 0 {
		verifyRec, err := verifyOwnershipToken(ctx, resolver, domainName, apex, mailDomain.VerificationToken)
		if err != nil {
			return externalDNSEvaluation{}, err
		}
		return externalDNSEvaluation{
			Records:        []domain.MailDomainRecord{verifyRec},
			VerificationOK: verifyRec.Status == domain.MailDomainRecordOK,
			AllRecordsOK:   false,
		}, nil
	}

	group, gctx := errgroup.WithContext(ctx)
	group.SetLimit(externalDNSLookupConcurrency)

	var (
		verifyRec      domain.MailDomainRecord
		receivingRec   domain.MailDomainRecord
		dkimRecs       = make([]domain.MailDomainRecord, len(mailDomain.SESDKIMTokens))
		mailFromMXRec  domain.MailDomainRecord
		mailFromSPFRec domain.MailDomainRecord
		rootSPFRec     domain.MailDomainRecord
		dmarcRec       domain.MailDomainRecord
		propagating    atomic.Bool
	)

	wantReceiving := receives(mailDomain)
	bounceDomain := sesMailFromDomain(domainName)
	bounceRel := relativeDNSName(bounceDomain, apex)
	sesDKIMReady := sesIdentity != nil &&
		strings.EqualFold(sesIdentity.DKIMStatus, "SUCCESS") &&
		sesIdentity.VerifiedForSendingStatus
	sesMailFromReady := sesIdentity != nil &&
		strings.EqualFold(sesIdentity.MailFromDomainStatus, "SUCCESS")

	// 1. Ownership verification TXT record.
	group.Go(func() error {
		rec, err := verifyOwnershipToken(gctx, resolver, domainName, apex, mailDomain.VerificationToken)
		if err != nil {
			return err
		}
		verifyRec = rec
		return nil
	})

	// 2. Receiving MX record (send_receive domains only).
	if wantReceiving {
		group.Go(func() error {
			expectedMX := sesInboundMXHost(mailDomain.SESRegion)
			rec, err := evaluateMXRecord(
				gctx,
				resolver,
				domain.MailDomainRecordReceiving,
				domainName,
				relativeDNSName(domainName, apex),
				expectedMX,
				true,
				nil,
			)
			if err != nil {
				return err
			}
			receivingRec = rec
			return nil
		})
	}

	// 3. Easy DKIM CNAME records.
	for i, rawTok := range mailDomain.SESDKIMTokens {
		idx := i
		tok := strings.TrimSpace(rawTok)
		group.Go(func() error {
			name := tok + "._domainkey." + domainName
			expectedTarget := tok + ".dkim.amazonses.com"
			rec := domain.MailDomainRecord{
				Purpose:      domain.MailDomainRecordSending,
				Type:         "CNAME",
				Name:         name,
				RelativeName: relativeDNSName(name, apex),
				Content:      expectedTarget,
				Status:       domain.MailDomainRecordMissing,
			}
			cname, err := resolver.LookupCNAME(gctx, name)
			if err != nil {
				if isDNSNotFound(err) {
					dkimRecs[idx] = rec
					return nil
				}
				return err
			}
			target := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(cname)), ".")
			normName := strings.TrimSuffix(strings.ToLower(name), ".")
			normExpected := strings.TrimSuffix(strings.ToLower(expectedTarget), ".")
			switch target {
			case "", normName:
				rec.Status = domain.MailDomainRecordMissing
			case normExpected:
				if sesDKIMReady {
					rec.Status = domain.MailDomainRecordOK
				} else {
					rec.Status = domain.MailDomainRecordMissing
					propagating.Store(true)
				}
			default:
				rec.Status = domain.MailDomainRecordConflict
				rec.Found = target
			}
			dkimRecs[idx] = rec
			return nil
		})
	}

	// 4. Custom MAIL FROM MX record.
	group.Go(func() error {
		expectedMX := sesFeedbackMXHost(mailDomain.SESRegion)
		rec, err := evaluateMXRecord(
			gctx,
			resolver,
			domain.MailDomainRecordSending,
			bounceDomain,
			bounceRel,
			expectedMX,
			sesMailFromReady,
			&propagating,
		)
		if err != nil {
			return err
		}
		mailFromMXRec = rec
		return nil
	})

	// 5. Custom MAIL FROM SPF TXT record.
	group.Go(func() error {
		rec, err := evaluateSPFRecord(
			gctx,
			resolver,
			bounceDomain,
			bounceRel,
			sesMailFromReady,
			&propagating,
		)
		if err != nil {
			return err
		}
		mailFromSPFRec = rec
		return nil
	})

	// 6. Root SPF TXT record.
	group.Go(func() error {
		rec, err := evaluateSPFRecord(
			gctx,
			resolver,
			domainName,
			relativeDNSName(domainName, apex),
			true,
			nil,
		)
		if err != nil {
			return err
		}
		rootSPFRec = rec
		return nil
	})

	// 7. DMARC TXT record.
	group.Go(func() error {
		dmarcName := "_dmarc." + domainName
		rec := domain.MailDomainRecord{
			Purpose:      domain.MailDomainRecordDMARC,
			Type:         "TXT",
			Name:         dmarcName,
			RelativeName: relativeDNSName(dmarcName, apex),
			Content:      externalDNSDefaultDMARC,
			Status:       domain.MailDomainRecordMissing,
		}
		txts, err := resolver.LookupTXT(gctx, dmarcName)
		if err != nil {
			if isDNSNotFound(err) {
				dmarcRec = rec
				return nil
			}
			return err
		}
		var dmarcs []string
		for _, raw := range txts {
			norm := normalizeRecordContent("TXT", raw)
			if recordTag(norm) == "v=dmarc1" {
				dmarcs = append(dmarcs, norm)
			}
		}
		switch len(dmarcs) {
		case 0:
			rec.Status = domain.MailDomainRecordMissing
		case 1:
			rec.Status = domain.MailDomainRecordOK
			rec.Content = dmarcs[0]
		default:
			rec.Status = domain.MailDomainRecordConflict
			rec.Found = strings.Join(dmarcs, "; ")
		}
		dmarcRec = rec
		return nil
	})

	if err := group.Wait(); err != nil {
		return externalDNSEvaluation{}, err
	}

	total := 5 + len(dkimRecs)
	if wantReceiving {
		total++
	}
	records := make([]domain.MailDomainRecord, 0, total)
	records = append(records, verifyRec)
	if wantReceiving {
		records = append(records, receivingRec)
	}
	records = append(records, dkimRecs...)
	records = append(records, mailFromMXRec, mailFromSPFRec, rootSPFRec, dmarcRec)

	verificationOK := verifyRec.Status == domain.MailDomainRecordOK
	allOK := verificationOK && len(mailDomain.SESDKIMTokens) > 0 && sesDKIMReady && sesMailFromReady
	if allOK {
		for _, rec := range records {
			if rec.Status != domain.MailDomainRecordOK {
				allOK = false
				break
			}
		}
	}

	return externalDNSEvaluation{
		Records:             records,
		VerificationOK:      verificationOK,
		AllRecordsOK:        allOK,
		ProviderPropagating: propagating.Load(),
	}, nil
}

func evaluateMXRecord(
	ctx context.Context,
	resolver mailtransport.PublicDNSResolver,
	purpose domain.MailDomainRecordPurpose,
	name, relativeName, expectedHost string,
	providerReady bool,
	propagating *atomic.Bool,
) (domain.MailDomainRecord, error) {
	rec := domain.MailDomainRecord{
		Purpose:      purpose,
		Type:         "MX",
		Name:         name,
		RelativeName: relativeName,
		Content:      expectedHost,
		Priority:     externalDNSMXPriority,
		Status:       domain.MailDomainRecordMissing,
	}
	mxs, err := resolver.LookupMX(ctx, name)
	if err != nil {
		if isDNSNotFound(err) {
			return rec, nil
		}
		return rec, err
	}
	hasExpected := false
	firstForeign := ""
	for _, mx := range mxs {
		if mx == nil {
			continue
		}
		raw := strings.TrimSpace(mx.Host)
		if raw == "" || raw == "." {
			continue
		}
		host := strings.TrimSuffix(strings.ToLower(raw), ".")
		if host == "" {
			continue
		}
		if host == expectedHost {
			hasExpected = true
		} else if firstForeign == "" {
			firstForeign = host
		}
	}
	switch {
	case firstForeign != "":
		rec.Status = domain.MailDomainRecordConflict
		rec.Found = firstForeign
	case hasExpected:
		if providerReady {
			rec.Status = domain.MailDomainRecordOK
		} else {
			rec.Status = domain.MailDomainRecordMissing
			if propagating != nil {
				propagating.Store(true)
			}
		}
	default:
		rec.Status = domain.MailDomainRecordMissing
	}
	return rec, nil
}

func evaluateSPFRecord(
	ctx context.Context,
	resolver mailtransport.PublicDNSResolver,
	name, relativeName string,
	providerReady bool,
	propagating *atomic.Bool,
) (domain.MailDomainRecord, error) {
	rec := domain.MailDomainRecord{
		Purpose:      domain.MailDomainRecordSending,
		Type:         "TXT",
		Name:         name,
		RelativeName: relativeName,
		Content:      externalDNSAmazonSPF,
		Status:       domain.MailDomainRecordMissing,
	}
	txts, err := resolver.LookupTXT(ctx, name)
	if err != nil {
		if isDNSNotFound(err) {
			return rec, nil
		}
		return rec, err
	}
	var spfs []string
	for _, raw := range txts {
		norm := normalizeRecordContent("TXT", raw)
		if recordTag(norm) == "v=spf1" {
			spfs = append(spfs, norm)
		}
	}
	switch len(spfs) {
	case 0:
		rec.Status = domain.MailDomainRecordMissing
	case 1:
		if spfIncludes(spfs[0], externalDNSAmazonSPF) {
			if providerReady {
				rec.Status = domain.MailDomainRecordOK
			} else {
				rec.Status = domain.MailDomainRecordMissing
				if propagating != nil {
					propagating.Store(true)
				}
			}
		} else {
			rec.Status = domain.MailDomainRecordConflict
			rec.Found = spfs[0]
			rec.Content = mergeSPFRecord(spfs[0], externalDNSAmazonInclude)
		}
	default:
		rec.Status = domain.MailDomainRecordConflict
		rec.Found = strings.Join(spfs, "; ")
	}
	return rec, nil
}
