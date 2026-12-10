package mailbox

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
)

func openDomainRepository(t *testing.T) *repository {
	t.Helper()
	repo, db := openRepository(t)
	createOwner(t, db, 1)
	createOwner(t, db, 2)
	return repo
}

func TestRepositoryKeepsADomainWithOneOrganization(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()
	first := &domain.MailDomain{OrganizationID: 1, Name: "news.example.com", ZoneID: "z", ZoneName: "example.com", CreatedBy: 1}
	if err := repo.CreateDomain(ctx, first, 2); err != nil {
		t.Fatalf("CreateDomain: %v", err)
	}
	if first.ID == 0 || first.Status != domain.MailDomainStatusPending || first.Records == nil {
		t.Fatalf("created = %+v", first)
	}
	if err := repo.CreateDomain(ctx, &domain.MailDomain{OrganizationID: 2, Name: "news.example.com", ZoneID: "z", ZoneName: "example.com", CreatedBy: 2}, 2); !errors.Is(err, ErrMailDomainTaken) {
		t.Fatalf("same name in another organization = %v", err)
	}
	if err := repo.CreateDomain(ctx, &domain.MailDomain{OrganizationID: 1, Name: "b.example.com", ZoneID: "z", ZoneName: "example.com", CreatedBy: 1}, 2); err != nil {
		t.Fatalf("second domain: %v", err)
	}
	if err := repo.CreateDomain(ctx, &domain.MailDomain{OrganizationID: 1, Name: "c.example.com", ZoneID: "z", ZoneName: "example.com", CreatedBy: 1}, 2); !errors.Is(err, ErrMailDomainLimitReached) {
		t.Fatalf("over the limit = %v", err)
	}
	if _, err := repo.FindDomain(ctx, 2, first.ID); !errors.Is(err, ErrMailDomainNotFound) {
		t.Fatalf("read across organizations = %v", err)
	}
	listed, err := repo.ListDomains(ctx, 1)
	if err != nil || len(listed) != 2 || listed[0].Name != "b.example.com" {
		t.Fatalf("listed = %+v, %v", listed, err)
	}
}

func TestRepositoryStoresADomainCheck(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()
	mailDomain := &domain.MailDomain{OrganizationID: 1, Name: "news.example.com", ZoneID: "z", ZoneName: "example.com", CreatedBy: 1}
	if err := repo.CreateDomain(ctx, mailDomain, 10); err != nil {
		t.Fatalf("CreateDomain: %v", err)
	}
	checked := time.Now().UTC().Truncate(time.Second)
	mailDomain.Status = domain.MailDomainStatusVerified
	mailDomain.SendingTag = "tag"
	mailDomain.CheckedAt, mailDomain.VerifiedAt = &checked, &checked
	mailDomain.Records = []domain.MailDomainRecord{{Purpose: domain.MailDomainRecordDMARC, Type: "TXT", Name: "_dmarc.news.example.com", Content: "v=DMARC1; p=none", Status: domain.MailDomainRecordOK}}
	if err := repo.UpdateDomain(ctx, mailDomain); err != nil {
		t.Fatalf("UpdateDomain: %v", err)
	}
	found, err := repo.FindDomainByName(ctx, "NEWS.example.com")
	if err != nil || found.Status != domain.MailDomainStatusVerified || found.SendingTag != "tag" ||
		len(found.Records) != 1 || found.Records[0].Content != "v=DMARC1; p=none" || found.VerifiedAt == nil {
		t.Fatalf("found = %+v, %v", found, err)
	}
	mailDomain.OrganizationID = 2
	if err := repo.UpdateDomain(ctx, mailDomain); !errors.Is(err, ErrMailDomainNotFound) {
		t.Fatalf("update across organizations = %v", err)
	}
}

func TestRepositoryDeletesOnlyADomainWithoutLiveMailboxes(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()
	mailDomain := &domain.MailDomain{OrganizationID: 1, Name: "news.example.com", ZoneID: "z", ZoneName: "example.com", CreatedBy: 1}
	if err := repo.CreateDomain(ctx, mailDomain, 10); err != nil {
		t.Fatalf("CreateDomain: %v", err)
	}
	mailbox := createMailbox(t, repo, "hello@news.example.com")
	// An address on a look-alike domain does not hold this one.
	createMailbox(t, repo, "hello@xnews.example.com")
	if err := repo.SetMailboxRoutingRule(ctx, mailbox.ID, "rule-1"); err != nil {
		t.Fatalf("SetMailboxRoutingRule: %v", err)
	}
	stored, err := repo.FindMailbox(ctx, 1, mailbox.ID)
	if err != nil || stored.RoutingRuleID != "rule-1" {
		t.Fatalf("stored = %+v, %v", stored, err)
	}

	if err := repo.DeleteDomain(ctx, 1, mailDomain.ID); !errors.Is(err, ErrMailDomainInUse) {
		t.Fatalf("delete in use = %v", err)
	}
	if err := repo.DeleteMailbox(ctx, 1, mailbox.ID); err != nil {
		t.Fatalf("DeleteMailbox: %v", err)
	}
	if err := repo.DeleteDomain(ctx, 2, mailDomain.ID); !errors.Is(err, ErrMailDomainNotFound) {
		t.Fatalf("delete across organizations = %v", err)
	}
	if err := repo.DeleteDomain(ctx, 1, mailDomain.ID); err != nil {
		t.Fatalf("DeleteDomain: %v", err)
	}
}

func TestRepositoryListsMailboxesWithoutARoutingRule(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()
	unrouted := createMailbox(t, repo, "hello@news.example.com")
	routed := createMailbox(t, repo, "sales@news.example.com")
	if err := repo.SetMailboxRoutingRule(ctx, routed.ID, "rule-1"); err != nil {
		t.Fatalf("SetMailboxRoutingRule: %v", err)
	}
	deleted := createMailbox(t, repo, "gone@news.example.com")
	if err := repo.DeleteMailbox(ctx, 1, deleted.ID); err != nil {
		t.Fatalf("DeleteMailbox: %v", err)
	}
	// Neither a look-alike domain nor another organization counts.
	createMailbox(t, repo, "hello@xnews.example.com")

	listed, err := repo.ListMailboxesWithoutRoutingRule(ctx, 1, "news.example.com")
	if err != nil || len(listed) != 1 || listed[0].ID != unrouted.ID {
		t.Fatalf("listed = %+v, %v", listed, err)
	}
	if other, err := repo.ListMailboxesWithoutRoutingRule(ctx, 2, "news.example.com"); err != nil || len(other) != 0 {
		t.Fatalf("other organization = %+v, %v", other, err)
	}
}

func TestRepositoryMovesTheDefaultDomainWithinAnOrganization(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()
	create := func(organizationID uint, name string, status domain.MailDomainStatus) *domain.MailDomain {
		t.Helper()
		mailDomain := &domain.MailDomain{OrganizationID: organizationID, Name: name, ZoneID: "z", ZoneName: "example.com", CreatedBy: organizationID}
		if err := repo.CreateDomain(ctx, mailDomain, 10); err != nil {
			t.Fatalf("CreateDomain(%s): %v", name, err)
		}
		mailDomain.Status = status
		if err := repo.UpdateDomain(ctx, mailDomain); err != nil {
			t.Fatalf("UpdateDomain(%s): %v", name, err)
		}
		return mailDomain
	}
	first := create(1, "a.example.com", domain.MailDomainStatusVerified)
	second := create(1, "b.example.com", domain.MailDomainStatusVerified)
	pending := create(1, "c.example.com", domain.MailDomainStatusPending)
	other := create(2, "d.example.com", domain.MailDomainStatusVerified)

	marked := func(organizationID uint) []string {
		t.Helper()
		listed, err := repo.ListDomains(ctx, organizationID)
		if err != nil {
			t.Fatal(err)
		}
		var names []string
		for _, mailDomain := range listed {
			if mailDomain.MarkedDefault {
				names = append(names, mailDomain.Name)
			}
		}
		return names
	}
	for _, id := range []uint{first.ID, second.ID, second.ID} {
		if err := repo.SetDefaultDomain(ctx, 1, id); err != nil {
			t.Fatalf("SetDefaultDomain(%d): %v", id, err)
		}
	}
	if err := repo.SetDefaultDomain(ctx, 2, other.ID); err != nil {
		t.Fatal(err)
	}
	if got := marked(1); len(got) != 1 || got[0] != second.Name {
		t.Fatalf("organization 1 marked = %v", got)
	}
	if got := marked(2); len(got) != 1 || got[0] != other.Name {
		t.Fatalf("organization 2 marked = %v", got)
	}
	if err := repo.SetDefaultDomain(ctx, 1, pending.ID); !errors.Is(err, ErrMailDomainNotVerified) {
		t.Fatalf("pending domain = %v", err)
	}
	if err := repo.SetDefaultDomain(ctx, 2, first.ID); !errors.Is(err, ErrMailDomainNotFound) {
		t.Fatalf("another organization's domain = %v", err)
	}
	if got := marked(1); len(got) != 1 || got[0] != second.Name {
		t.Fatalf("a refused choice changed the mark: %v", got)
	}
}

func TestRepositoryCountsLiveMailboxesPerDomain(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()
	createMailbox(t, repo, "sales@a.example.com")
	gone := createMailbox(t, repo, "old@a.example.com")
	createMailbox(t, repo, "help@B.example.com")
	if err := repo.DeleteMailbox(ctx, 1, gone.ID); err != nil {
		t.Fatal(err)
	}
	counts, err := repo.CountMailboxesByDomain(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	if counts["a.example.com"] != 1 || counts["b.example.com"] != 1 || len(counts) != 2 {
		t.Fatalf("counts = %v", counts)
	}
	if others, err := repo.CountMailboxesByDomain(ctx, 2); err != nil || len(others) != 0 {
		t.Fatalf("another organization's counts = %v, %v", others, err)
	}
}

func TestRepositoryOwnDNSCompetingPendingClaimsAndConcurrentVerify(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()

	claim1 := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "token-org-1",
		SESRegion:         "ap-northeast-1",
		SESDKIMTokens:     []string{"tok1", "tok2", "tok3"},
		CreatedBy:         1,
	}
	claim2 := &domain.MailDomain{
		OrganizationID:    2,
		Name:              "example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "token-org-2",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         2,
	}
	if err := repo.CreateDomain(ctx, claim1, domain.MaxMailDomainsPerOrganization); err != nil {
		t.Fatalf("CreateDomain org 1: %v", err)
	}
	if err := repo.CreateDomain(ctx, claim2, domain.MaxMailDomainsPerOrganization); err != nil {
		t.Fatalf("CreateDomain org 2 competing pending claim: %v", err)
	}
	// Same organization cannot create a duplicate pending claim on the same domain.
	dup := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "token-dup",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         1,
	}
	if err := repo.CreateDomain(ctx, dup, domain.MaxMailDomainsPerOrganization); !errors.Is(err, ErrMailDomainTaken) {
		t.Fatalf("same-org duplicate claim err = %v; want ErrMailDomainTaken", err)
	}

	// Competing subdomain pending claim by org 2 should also be cleaned up when org 1 verifies example.com.
	subClaim2 := &domain.MailDomain{
		OrganizationID:    2,
		Name:              "sub.example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "token-sub-2",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         2,
	}
	if err := repo.CreateDomain(ctx, subClaim2, domain.MaxMailDomainsPerOrganization); err != nil {
		t.Fatalf("CreateDomain org 2 sub claim: %v", err)
	}

	// Concurrent VerifyDomain allows exactly one winner under idx_mail_domains_verified_name.
	now := time.Now().UTC().Truncate(time.Second)
	claim1.CheckedAt, claim1.VerifiedAt = &now, &now
	claim2.CheckedAt, claim2.VerifiedAt = &now, &now

	errs := make([]error, 2)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i, target := range []*domain.MailDomain{claim1, claim2} {
		wg.Add(1)
		go func(idx int, d *domain.MailDomain) {
			defer wg.Done()
			<-start
			errs[idx] = repo.VerifyDomain(ctx, d)
		}(i, target)
	}
	close(start)
	wg.Wait()

	winners := 0
	losers := 0
	for _, err := range errs {
		if err == nil {
			winners++
		} else if errors.Is(err, ErrMailDomainTaken) || errors.Is(err, ErrMailDomainNotFound) {
			losers++
		} else {
			t.Fatalf("unexpected VerifyDomain error: %v", err)
		}
	}
	if winners != 1 || losers != 1 {
		t.Fatalf("concurrent VerifyDomain winners=%d losers=%d errs=%v", winners, losers, errs)
	}

	// FindDomainByName returns the verified winner, and competing pending claims from the loser are gone.
	found, err := repo.FindDomainByName(ctx, "example.com")
	if err != nil || found.Status != domain.MailDomainStatusVerified {
		t.Fatalf("FindDomainByName = %+v, %v", found, err)
	}
	byName, err := repo.ListDomainsByName(ctx, "example.com")
	if err != nil || len(byName) != 1 || byName[0].ID != found.ID {
		t.Fatalf("ListDomainsByName after verify = %+v, %v", byName, err)
	}
	// A new pending claim on an already-verified domain is rejected.
	otherOrg := uint(2)
	if found.OrganizationID == 2 {
		otherOrg = 1
	}
	if err := repo.CreateDomain(ctx, &domain.MailDomain{
		OrganizationID:    otherOrg,
		Name:              "example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "late-claim",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         otherOrg,
	}, domain.MaxMailDomainsPerOrganization); !errors.Is(err, ErrMailDomainTaken) {
		t.Fatalf("new pending claim on verified domain err = %v; want ErrMailDomainTaken", err)
	}
}

func TestRepositoryListsExternalDNSDomainsForHierarchyPollingAndAudit(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()

	old := time.Now().UTC().Add(-48 * time.Hour).Truncate(time.Second)
	recent := time.Now().UTC().Add(-1 * time.Hour).Truncate(time.Second)

	verifiedApex := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "corp.example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-apex",
		SESRegion:         "ap-northeast-1",
		SESDKIMTokens:     []string{"d1", "d2", "d3"},
		CreatedBy:         1,
	}
	if err := repo.CreateDomain(ctx, verifiedApex, 10); err != nil {
		t.Fatalf("CreateDomain verifiedApex: %v", err)
	}
	verifiedApex.CheckedAt, verifiedApex.VerifiedAt = &old, &old
	if err := repo.VerifyDomain(ctx, verifiedApex); err != nil {
		t.Fatalf("VerifyDomain verifiedApex: %v", err)
	}

	verifiedRecent := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "mail.corp.example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-sub",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         1,
	}
	if err := repo.CreateDomain(ctx, verifiedRecent, 10); err != nil {
		t.Fatalf("CreateDomain verifiedRecent: %v", err)
	}
	verifiedRecent.CheckedAt, verifiedRecent.VerifiedAt = &recent, &recent
	if err := repo.VerifyDomain(ctx, verifiedRecent); err != nil {
		t.Fatalf("VerifyDomain verifiedRecent: %v", err)
	}

	pendingExt := &domain.MailDomain{
		OrganizationID:    2,
		Name:              "pending.other.test",
		ZoneName:          "other.test",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-pend",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         2,
	}
	if err := repo.CreateDomain(ctx, pendingExt, 10); err != nil {
		t.Fatalf("CreateDomain pendingExt: %v", err)
	}

	// Cloudflare pending domain must not show up in external_dns_ses pending list.
	cfPending := &domain.MailDomain{
		OrganizationID: 2,
		Name:           "cf.other.test",
		ZoneID:         "z",
		ZoneName:       "other.test",
		DNSMode:        domain.MailDomainDNSModeCloudflareOperator,
		CreatedBy:      2,
	}
	if err := repo.CreateDomain(ctx, cfPending, 10); err != nil {
		t.Fatalf("CreateDomain cfPending: %v", err)
	}

	byApex, err := repo.ListVerifiedDomainsByApex(ctx, "example.com")
	if err != nil || len(byApex) != 2 {
		t.Fatalf("ListVerifiedDomainsByApex = %+v, %v", byApex, err)
	}
	if len(byApex[0].SESDKIMTokens) != 3 || byApex[0].SESDKIMTokens[0] != "d1" {
		t.Fatalf("persisted SESDKIMTokens = %v", byApex[0].SESDKIMTokens)
	}

	pendingList, err := repo.ListPendingExternalDNSDomains(ctx, 10)
	if err != nil || len(pendingList) != 1 || pendingList[0].ID != pendingExt.ID {
		t.Fatalf("ListPendingExternalDNSDomains = %+v, %v", pendingList, err)
	}

	auditCutoff := time.Now().UTC().Add(-24 * time.Hour)
	dueAudit, err := repo.ListVerifiedExternalDNSDomainsForAudit(ctx, auditCutoff, 10)
	if err != nil || len(dueAudit) != 1 || dueAudit[0].ID != verifiedApex.ID {
		t.Fatalf("ListVerifiedExternalDNSDomainsForAudit = %+v, %v", dueAudit, err)
	}
}

func TestRepositoryConcurrentVerifyAncestorDescendantRace(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()

	apexClaim := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-apex",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         1,
	}
	subClaim := &domain.MailDomain{
		OrganizationID:    2,
		Name:              "sub.example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-sub",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         2,
	}
	if err := repo.CreateDomain(ctx, apexClaim, 10); err != nil {
		t.Fatalf("CreateDomain apex: %v", err)
	}
	if err := repo.CreateDomain(ctx, subClaim, 10); err != nil {
		t.Fatalf("CreateDomain sub: %v", err)
	}

	now := time.Now().UTC().Truncate(time.Second)
	apexClaim.CheckedAt, apexClaim.VerifiedAt = &now, &now
	subClaim.CheckedAt, subClaim.VerifiedAt = &now, &now

	errs := make([]error, 2)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i, target := range []*domain.MailDomain{apexClaim, subClaim} {
		wg.Add(1)
		go func(idx int, d *domain.MailDomain) {
			defer wg.Done()
			<-start
			errs[idx] = repo.VerifyDomain(ctx, d)
		}(i, target)
	}
	close(start)
	wg.Wait()

	winners := 0
	losers := 0
	for _, err := range errs {
		if err == nil {
			winners++
		} else if errors.Is(err, ErrMailDomainTaken) || errors.Is(err, ErrMailDomainNotFound) {
			losers++
		} else {
			t.Fatalf("unexpected VerifyDomain error: %v", err)
		}
	}
	if winners != 1 || losers != 1 {
		t.Fatalf("concurrent ancestor/descendant VerifyDomain winners=%d losers=%d errs=%v", winners, losers, errs)
	}

	// Deterministic check: even if a descendant row exists alongside an already-verified ancestor
	// of another org, VerifyDomain itself must refuse under the apex lock with ErrMailDomainTaken.
	org1Apex := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "corp.test",
		ZoneName:          "corp.test",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-corp",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         1,
	}
	if err := repo.CreateDomain(ctx, org1Apex, 10); err != nil {
		t.Fatalf("CreateDomain corp.test: %v", err)
	}
	org1Apex.CheckedAt, org1Apex.VerifiedAt = &now, &now
	if err := repo.VerifyDomain(ctx, org1Apex); err != nil {
		t.Fatalf("VerifyDomain corp.test: %v", err)
	}
	org2Sub := &domain.MailDomain{
		OrganizationID:    2,
		Name:              "mail.corp.test",
		ZoneName:          "corp.test",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-mail-corp",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         2,
	}
	if err := repo.CreateDomain(ctx, org2Sub, 10); err != nil {
		t.Fatalf("CreateDomain mail.corp.test: %v", err)
	}
	org2Sub.CheckedAt, org2Sub.VerifiedAt = &now, &now
	if err := repo.VerifyDomain(ctx, org2Sub); !errors.Is(err, ErrMailDomainTaken) {
		t.Fatalf("VerifyDomain descendant while other org owns verified ancestor err = %v; want ErrMailDomainTaken", err)
	}
}

func TestRepositoryVerifyDomainPreservesOtherOrgPreviouslyVerifiedRow(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()

	org1 := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-1",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         1,
	}
	if err := repo.CreateDomain(ctx, org1, 10); err != nil {
		t.Fatalf("CreateDomain org1: %v", err)
	}
	now := time.Now().UTC().Truncate(time.Second)
	org1.CheckedAt, org1.VerifiedAt = &now, &now
	if err := repo.VerifyDomain(ctx, org1); err != nil {
		t.Fatalf("VerifyDomain org1: %v", err)
	}
	// Org 1 temporarily regresses to pending (e.g. EnableMailDomainReceiving or drift) while VerifiedAt remains set.
	org1.Status = domain.MailDomainStatusPending
	if err := repo.UpdateDomain(ctx, org1); err != nil {
		t.Fatalf("UpdateDomain org1 pending: %v", err)
	}

	org2 := &domain.MailDomain{
		OrganizationID:    2,
		Name:              "sub.example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-2",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         2,
	}
	if err := repo.CreateDomain(ctx, org2, 10); err != nil {
		t.Fatalf("CreateDomain org2: %v", err)
	}
	org2.CheckedAt, org2.VerifiedAt = &now, &now
	if err := repo.VerifyDomain(ctx, org2); !errors.Is(err, ErrMailDomainTaken) {
		t.Fatalf("VerifyDomain org2 while org1 has VerifiedAt set err = %v; want ErrMailDomainTaken", err)
	}
	if _, err := repo.FindDomain(ctx, 1, org1.ID); err != nil {
		t.Fatalf("org1 previously-verified domain was deleted: %v", err)
	}
}

func TestRepositoryDeleteDomainScopesMailboxAndTemplateCheckByOrg(t *testing.T) {
	repo, db := openRepository(t)
	ctx := context.Background()
	createOwner(t, db, 1)
	createOwner(t, db, 2)

	org1 := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "shared.example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-1",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         1,
	}
	org2 := &domain.MailDomain{
		OrganizationID:    2,
		Name:              "shared.example.com",
		ZoneName:          "example.com",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-2",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         2,
	}
	if err := repo.CreateDomain(ctx, org1, 10); err != nil {
		t.Fatalf("CreateDomain org1: %v", err)
	}
	if err := repo.CreateDomain(ctx, org2, 10); err != nil {
		t.Fatalf("CreateDomain org2: %v", err)
	}
	// Org 1 owns a live mailbox and a transactional template on shared.example.com.
	createMailbox(t, repo, "alice@shared.example.com")
	if err := db.Create(&MailTemplatePO{
		OrganizationID: 1,
		Name:           "Welcome",
		Subject:        "Hi",
		Kind:           string(domain.MailTemplateTransactional),
		FromAddress:    ptr("noreply@shared.example.com"),
		CreatedBy:      1,
	}).Error; err != nil {
		t.Fatalf("create org1 template: %v", err)
	}

	// Org 2 deleting its own pending claim must succeed (must not be blocked by Org 1's mailbox/template).
	if err := repo.DeleteDomain(ctx, 2, org2.ID); err != nil {
		t.Fatalf("org2 DeleteDomain blocked by org1 resources: %v", err)
	}
	// Org 1 still cannot delete while its own mailbox/template exists.
	if err := repo.DeleteDomain(ctx, 1, org1.ID); !errors.Is(err, ErrMailDomainInUse) {
		t.Fatalf("org1 DeleteDomain err = %v; want ErrMailDomainInUse", err)
	}
}

func ptr(s string) *string { return &s }

func TestRepositoryConcurrentCreateEnforcesPendingExternalDNSCap(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()

	const attempts = 6
	errs := make([]error, attempts)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < attempts; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-start
			errs[idx] = repo.CreateDomain(ctx, &domain.MailDomain{
				OrganizationID:    1,
				Name:              fmt.Sprintf("d%d.example.com", idx),
				ZoneName:          "example.com",
				DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
				VerificationToken: fmt.Sprintf("tok-%d", idx),
				SESRegion:         "ap-northeast-1",
				CreatedBy:         1,
			}, domain.MaxMailDomainsPerOrganization)
		}(i)
	}
	close(start)
	wg.Wait()

	created := 0
	limited := 0
	for _, err := range errs {
		if err == nil {
			created++
		} else if errors.Is(err, ErrMailDomainLimitReached) {
			limited++
		} else {
			t.Fatalf("unexpected CreateDomain error: %v", err)
		}
	}
	if created != domain.MaxPendingExternalDNSDomainsPerOrganization || limited != attempts-domain.MaxPendingExternalDNSDomainsPerOrganization {
		t.Fatalf("concurrent CreateDomain created=%d limited=%d errs=%v", created, limited, errs)
	}
}

func TestRepositoryHierarchyConflictBeyondHundredSiblings(t *testing.T) {
	repo, db := openRepository(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	// Create 105 verified sibling subdomains under shared.example across 11 organizations (10 per org).
	for orgID := uint(1); orgID <= 11; orgID++ {
		createOwner(t, db, orgID)
		perOrg := 10
		if orgID == 11 {
			perOrg = 5
		}
		for j := 0; j < perOrg; j++ {
			idx := int(orgID-1)*10 + j + 1
			d := &domain.MailDomain{
				OrganizationID:    orgID,
				Name:              fmt.Sprintf("s%03d.shared.example", idx),
				ZoneName:          "shared.example",
				DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
				VerificationToken: fmt.Sprintf("tok-%d", idx),
				SESRegion:         "ap-northeast-1",
				CreatedBy:         orgID,
			}
			if err := repo.CreateDomain(ctx, d, domain.MaxMailDomainsPerOrganization); err != nil {
				t.Fatalf("CreateDomain %s: %v", d.Name, err)
			}
			d.CheckedAt, d.VerifiedAt = &now, &now
			if err := repo.VerifyDomain(ctx, d); err != nil {
				t.Fatalf("VerifyDomain %s: %v", d.Name, err)
			}
		}
	}

	svc := &service{domains: repo}
	if err := svc.checkCrossOrgHierarchy(ctx, 99, "sub.s105.shared.example", "shared.example"); !errors.Is(err, ErrMailDomainTaken) {
		t.Fatalf("hierarchy check beyond 100 siblings err = %v; want ErrMailDomainTaken", err)
	}
}

func TestRepositoryUpdateDomainNeverErasesVerifiedAt(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()

	dom := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "keep-verified.test",
		ZoneName:          "keep-verified.test",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-kv",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         1,
	}
	if err := repo.CreateDomain(ctx, dom, 10); err != nil {
		t.Fatalf("CreateDomain: %v", err)
	}
	staleCopy := *dom
	now := time.Now().UTC().Truncate(time.Second)
	dom.CheckedAt, dom.VerifiedAt = &now, &now
	if err := repo.VerifyDomain(ctx, dom); err != nil {
		t.Fatalf("VerifyDomain: %v", err)
	}

	// Stale writer with VerifiedAt == nil must never erase an existing non-null verified_at.
	staleCopy.Status = domain.MailDomainStatusPending
	staleCopy.VerifiedAt = nil
	staleCopy.CheckedAt = &now
	if err := repo.UpdateDomain(ctx, &staleCopy); err != nil {
		t.Fatalf("UpdateDomain(stale): %v", err)
	}
	reloaded, err := repo.FindDomain(ctx, 1, dom.ID)
	if err != nil {
		t.Fatalf("FindDomain: %v", err)
	}
	if reloaded.VerifiedAt == nil {
		t.Fatalf("UpdateDomain erased non-null verified_at: %+v", reloaded)
	}
}

func TestRepositoryUpdatePendingAndDeletePendingExternalDNSDomainGuards(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()

	dom := &domain.MailDomain{
		OrganizationID:    1,
		Name:              "guarded.test",
		ZoneName:          "guarded.test",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-g",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         1,
	}
	if err := repo.CreateDomain(ctx, dom, 10); err != nil {
		t.Fatalf("CreateDomain: %v", err)
	}
	staleCopy := *dom
	now := time.Now().UTC().Truncate(time.Second)
	dom.CheckedAt, dom.VerifiedAt = &now, &now
	if err := repo.VerifyDomain(ctx, dom); err != nil {
		t.Fatalf("VerifyDomain: %v", err)
	}

	// UpdatePendingDomain must not overwrite a concurrently verified domain.
	staleCopy.Status = domain.MailDomainStatusPending
	staleCopy.LastError = "stale poll"
	updated, err := repo.UpdatePendingDomain(ctx, &staleCopy)
	if err != nil || updated {
		t.Fatalf("UpdatePendingDomain on verified row = (%v, %v); want (false, nil)", updated, err)
	}
	// DeletePendingExternalDNSDomain must not delete a verified row.
	deleted, err := repo.DeletePendingExternalDNSDomain(ctx, 1, dom.ID)
	if err != nil || deleted {
		t.Fatalf("DeletePendingExternalDNSDomain on verified row = (%v, %v); want (false, nil)", deleted, err)
	}
	// Even after regressing to pending, a previously-verified row (verified_at IS NOT NULL) must not be deleted.
	dom.Status = domain.MailDomainStatusPending
	if updateDomainErr := repo.UpdateDomain(ctx, dom); updateDomainErr != nil {
		t.Fatalf("UpdateDomain regress to pending: %v", updateDomainErr)
	}
	deleted, err = repo.DeletePendingExternalDNSDomain(ctx, 1, dom.ID)
	if err != nil || deleted {
		t.Fatalf("DeletePendingExternalDNSDomain on previously-verified row = (%v, %v); want (false, nil)", deleted, err)
	}
	if _, findDomainErr := repo.FindDomain(ctx, 1, dom.ID); findDomainErr != nil {
		t.Fatalf("previously-verified domain was deleted: %v", findDomainErr)
	}

	// A never-verified pending external_dns_ses row IS deleted cleanly.
	neverVerified := &domain.MailDomain{
		OrganizationID:    2,
		Name:              "ephemeral.test",
		ZoneName:          "ephemeral.test",
		DNSMode:           domain.MailDomainDNSModeExternalDNSSES,
		VerificationToken: "tok-e",
		SESRegion:         "ap-northeast-1",
		CreatedBy:         2,
	}
	if createDomainErr := repo.CreateDomain(ctx, neverVerified, 10); createDomainErr != nil {
		t.Fatalf("CreateDomain neverVerified: %v", createDomainErr)
	}
	deleted, err = repo.DeletePendingExternalDNSDomain(ctx, 2, neverVerified.ID)
	if err != nil || !deleted {
		t.Fatalf("DeletePendingExternalDNSDomain on never-verified row = (%v, %v); want (true, nil)", deleted, err)
	}
}

func TestRepositoryVerifyDomainAllowsCloudflareSubdomainsAcrossOrgs(t *testing.T) {
	repo := openDomainRepository(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	org1 := &domain.MailDomain{
		OrganizationID: 1,
		Name:           "cf.example",
		ZoneID:         "z1",
		ZoneName:       "cf.example",
		DNSMode:        domain.MailDomainDNSModeCloudflareOperator,
		CreatedBy:      1,
	}
	if err := repo.CreateDomain(ctx, org1, 10); err != nil {
		t.Fatalf("CreateDomain org1: %v", err)
	}
	org1.CheckedAt, org1.VerifiedAt = &now, &now
	if err := repo.VerifyDomain(ctx, org1); err != nil {
		t.Fatalf("VerifyDomain org1: %v", err)
	}

	org2 := &domain.MailDomain{
		OrganizationID: 2,
		Name:           "sub.cf.example",
		ZoneID:         "z1",
		ZoneName:       "cf.example",
		DNSMode:        domain.MailDomainDNSModeCloudflareOperator,
		CreatedBy:      2,
	}
	if err := repo.CreateDomain(ctx, org2, 10); err != nil {
		t.Fatalf("CreateDomain org2: %v", err)
	}
	org2.CheckedAt, org2.VerifiedAt = &now, &now
	if err := repo.VerifyDomain(ctx, org2); err != nil {
		t.Fatalf("VerifyDomain org2 Cloudflare subdomain err = %v; want nil", err)
	}
}
