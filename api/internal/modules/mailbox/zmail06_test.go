package mailbox

import (
	"context"
	"errors"
	"testing"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
)

func TestZMAIL06PublicDomainCreationAndCapBypassesBlocked(t *testing.T) {
	ctx := context.Background()
	viewer := viewerOf(7, 700, domain.OrganizationRoleOwner)

	newFixture := func(customDomains, production bool) *publicMailboxTestFixture {
		t.Helper()
		f := newPublicMailboxTestFixture(t, Settings{
			Domain:               "zmail.im",
			PublicDomains:        []string{"zmail.im", "zmail.ai"},
			PublicLimitPerUser:   1,
			PublicMinLocalLen:    4,
			CustomDomainsEnabled: customDomains,
			EmailWorker:          "zmail-email-worker",
			Production:           production,
			DailySendLimit:       200,
			MaxMailboxes:         50,
		})
		f.service.domainProvider = newFakeZones()
		f.service.zones = newFakeMailZones(f.domains)
		f.service.inviter = &fakeInviter{pending: map[string]*domain.OrganizationInvitation{}}
		_ = f.domains.CreateDomain(ctx, &domain.MailDomain{
			OrganizationID: 7,
			Name:           "acme.example",
			Status:         domain.MailDomainStatusVerified,
		}, 10)
		return f
	}

	for _, tc := range []struct {
		name          string
		customDomains bool
		production    bool
	}{
		{name: "custom_domains_enabled", customDomains: true, production: false},
		{name: "production_without_custom_domains", customDomains: false, production: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(tc.customDomains, tc.production)

			// 1. POST /mailboxes bypass attempts: empty domain (defaults to zmail.im), explicit primary,
			// explicit secondary, brand-impersonation handles, short handles, shared mailboxes.
			attempts := []CreateMailboxInput{
				{LocalPart: "zmail", DisplayName: "Zmail", Type: domain.MailboxTypePersonal, OwnerUserID: 700},
				{LocalPart: "notify", DisplayName: "Notify", Domain: "zmail.im", Type: domain.MailboxTypePersonal, OwnerUserID: 700},
				{LocalPart: "official", DisplayName: "Official", Domain: "zmail.ai", Type: domain.MailboxTypeShared, Members: []MailboxMemberInput{{UserID: 700, Permission: domain.MailboxPermissionSend}}},
				{LocalPart: "ai", DisplayName: "Short", Domain: "zmail.im", Type: domain.MailboxTypePersonal, OwnerUserID: 700},
				{LocalPart: "alice", DisplayName: "Alice", Domain: "zmail.im", Type: domain.MailboxTypePersonal, OwnerUserID: 700},
			}
			for _, in := range attempts {
				if mb, err := f.service.CreateMailbox(ctx, viewer, in); !errors.Is(err, ErrMailDomainNotVerified) {
					t.Fatalf("CreateMailbox(%s@%s) = (%+v, %v); want ErrMailDomainNotVerified", in.LocalPart, in.Domain, mb, err)
				}
			}

			// 2. Claim a legitimate public mailbox via ClaimPublicMailbox; verify it still succeeds.
			claimed, err := f.service.ClaimPublicMailbox(ctx, viewer, ClaimPublicMailboxInput{
				LocalPart:   "alice",
				Domain:      "zmail.im",
				DisplayName: "Alice",
			})
			if err != nil {
				t.Fatalf("ClaimPublicMailbox: %v", err)
			}

			// 3. POST /mailbox-imports (dry_run and live) must reject shared/public domains BEFORE
			// checking taken addresses (no existence oracle and no bypass of claim caps/blocklist).
			for _, dryRun := range []bool{true, false} {
				report, importMailboxesErr := f.service.ImportMailboxes(ctx, viewer, []MailboxImportRow{
					{Address: "alice@zmail.im", DisplayName: "Taken", Members: "u700@people.test:send"},
					{Address: "billing@zmail.im", DisplayName: "Billing", Members: "u700@people.test:send"},
					{Address: "verify@zmail.ai", DisplayName: "Verify", Members: "u700@people.test:send"},
				}, dryRun)
				if importMailboxesErr != nil {
					t.Fatalf("ImportMailboxes(dryRun=%t): %v", dryRun, importMailboxesErr)
				}
				if report.Succeeded != 0 || report.Failed != 3 {
					t.Fatalf("ImportMailboxes(dryRun=%t) succeeded=%d failed=%d; want 0, 3", dryRun, report.Succeeded, report.Failed)
				}
				for _, row := range report.Rows {
					if row.ErrorCode != domain.CodeMailDomainNotVerified {
						t.Fatalf("import row %s error_code = %q; want %q", row.Address, row.ErrorCode, domain.CodeMailDomainNotVerified)
					}
				}
			}

			// 4. POST /member-imports must fail with MAILBOX.IMPORT_DOMAIN_REQUIRED even when the
			// shared-domain address is already taken (closing the existence oracle).
			rosterReport, err := f.service.ImportMembers(ctx, viewer, MemberImportInput{
				DryRun: true,
				Domain: "zmail.im",
				Rows: []MemberImportRow{
					{Email: "newuser@acme.example", Name: "New User", Role: "member", Mailbox: "alice@zmail.im"},
					{Email: "other@acme.example", Name: "Other User", Role: "member", Mailbox: "freehandle@zmail.im"},
				},
			})
			if err != nil {
				t.Fatalf("ImportMembers: %v", err)
			}
			for _, row := range rosterReport.Rows {
				if row.Status != MemberImportFailed || row.ErrorCode != domain.CodeMemberImportDomainRequired {
					t.Fatalf("member import row %s = (%s, %s, %s); want failed:%s",
						row.Address, row.Status, row.SkipReason, row.ErrorCode, domain.CodeMemberImportDomainRequired)
				}
			}

			// 5. HandOverMailbox on a public-domain mailbox must be refused so users cannot clear
			// owner_user_id and reset their claim cap.
			if _, err := f.service.HandOverMailbox(ctx, viewer, claimed.ID, 700); !errors.Is(err, ErrMailboxAccessConflict) {
				t.Fatalf("HandOverMailbox on public mailbox = %v; want ErrMailboxAccessConflict", err)
			}

			// 6. Legitimate verified custom domain creation still works when CustomDomainsEnabled is true.
			if tc.customDomains {
				custom, err := f.service.CreateMailbox(ctx, viewer, CreateMailboxInput{
					LocalPart:   "billing",
					DisplayName: "Billing",
					Domain:      "acme.example",
					Type:        domain.MailboxTypeShared,
					Members:     []MailboxMemberInput{{UserID: 700, Permission: domain.MailboxPermissionSend}},
				})
				if err != nil || custom.Address != "billing@acme.example" {
					t.Fatalf("CreateMailbox on custom domain = (%+v, %v)", custom, err)
				}
			}
		})
	}
}

func TestZMAIL06ListUserPublicMailboxesCountsCreatedByPostgres(t *testing.T) {
	repo, _ := openRepository(t)
	ctx := context.Background()

	// Seed a public-domain shared mailbox created by user 42 whose owner_user_id is NULL
	// (e.g., created prior to ZMAIL-06 fix or handed over). It must still count against user 42's cap.
	mb := &domain.Mailbox{
		OrganizationID: 9,
		CreatedBy:      42,
		Address:        "legacy@zmail.im",
		DisplayName:    "Legacy",
		Type:           domain.MailboxTypeShared,
		Origin:         domain.MailboxOriginZmail,
	}
	if err := repo.CreateMailbox(ctx, mb, config.DefaultMailboxMaxPerOrganization); err != nil {
		t.Fatalf("CreateMailbox: %v", err)
	}
	claims, err := repo.ListUserPublicMailboxes(ctx, 42, []string{"zmail.im"})
	if err != nil {
		t.Fatalf("ListUserPublicMailboxes: %v", err)
	}
	if len(claims) != 1 || claims[0].Address != "legacy@zmail.im" {
		t.Fatalf("claims = %+v; want 1 claim for legacy@zmail.im", claims)
	}
}
