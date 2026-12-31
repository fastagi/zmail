package migrations

import (
	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/infra/migration"
)

func init() {
	register("2027_01_11_090000_add_organization_kind", &addOrganizationKind{
		BaseMigration: migration.BaseMigration{UseTransaction: true},
	})
}

type addOrganizationKind struct {
	migration.BaseMigration
}

// Up separates personal spaces from teams and allows each account one personal space. Organizations
// the first-run screen created as "Personal" become their creator's personal space when nobody else
// ever had a way in: the creator is the only member and no invitation was ever made. When an account
// has several, the oldest one is chosen and the others stay teams.
func (*addOrganizationKind) Up(db *gorm.DB) error {
	return execStatements(db,
		`ALTER TABLE organizations ADD COLUMN kind varchar(16) NOT NULL DEFAULT 'team'`,
		`ALTER TABLE organizations ADD CONSTRAINT chk_organizations_kind CHECK (kind IN ('team', 'personal'))`,
		`UPDATE organizations SET kind = 'personal' WHERE id IN (
			SELECT DISTINCT ON (candidates.created_by) candidates.id
			FROM organizations AS candidates
			WHERE candidates.name = 'Personal'
			  AND EXISTS (SELECT 1 FROM organization_memberships AS owners
			    WHERE owners.organization_id = candidates.id AND owners.user_id = candidates.created_by AND owners.role = 'owner')
			  AND NOT EXISTS (SELECT 1 FROM organization_memberships AS others
			    WHERE others.organization_id = candidates.id AND others.user_id <> candidates.created_by)
			  AND NOT EXISTS (SELECT 1 FROM organization_invitations AS invitations
			    WHERE invitations.organization_id = candidates.id)
			ORDER BY candidates.created_by, candidates.created_at, candidates.id
		)`,
		`CREATE UNIQUE INDEX idx_organizations_personal_owner ON organizations (created_by) WHERE kind = 'personal'`,
	)
}

// Down keeps every personal space as an ordinary organization.
func (*addOrganizationKind) Down(db *gorm.DB) error {
	return execStatements(db,
		`DROP INDEX IF EXISTS idx_organizations_personal_owner`,
		`ALTER TABLE organizations DROP CONSTRAINT IF EXISTS chk_organizations_kind`,
		`ALTER TABLE organizations DROP COLUMN IF EXISTS kind`,
	)
}
