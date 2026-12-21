package organization

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/fastagi/zmail/api/internal/capabilities/crypto"
	"github.com/fastagi/zmail/api/internal/domain"
	auditstarter "github.com/fastagi/zmail/api/internal/modules/audit"
	"github.com/fastagi/zmail/api/internal/modules/user"
)

// personalOrganizationName is stored for operators; browsers show their own translated label.
const personalOrganizationName = "Personal"

// closedPersonalReason is the suspension reason of a personal space whose account was deleted.
const closedPersonalReason = "account deleted"

var _ user.AccountDeletionCleaner = (*service)(nil)

// EnsurePersonal returns the caller's personal space, creating it on first use. The flag reports
// whether this call created it.
func (s *service) EnsurePersonal(ctx context.Context, userID uint) (*domain.OrganizationMembership, bool, error) {
	if userID == 0 {
		return nil, false, domain.ErrInvalidInput
	}
	generated, err := crypto.GenerateKeyHex(8)
	if err != nil {
		return nil, false, fmt.Errorf("generate personal space slug: %w", err)
	}
	membership, created, err := s.repo.EnsurePersonal(ctx, &domain.Organization{
		Name:      personalOrganizationName,
		Slug:      "me-" + generated,
		Kind:      domain.OrganizationKindPersonal,
		CreatedBy: userID,
	})
	if err != nil {
		return nil, false, fmt.Errorf("ensure personal space: %w", err)
	}
	if !created {
		return membership, false, nil
	}
	s.audit(ctx, auditstarter.Change{
		Action:     "create",
		Resource:   "organizations",
		TargetType: "organization",
		TargetID:   strconv.FormatUint(uint64(membership.OrganizationID), 10),
		Result:     domain.AuditResultSuccess,
		Metadata:   map[string]any{"role": domain.OrganizationRoleOwner, "kind": domain.OrganizationKindPersonal},
	})
	s.publish(ctx, domain.NewOrganizationMemberJoinedEvent(membership.OrganizationID, membership.UserID, membership.ID, s.now()))
	return membership, true, nil
}

// AccountDeletionCleanerName identifies the optional starter cleaner.
func (s *service) AccountDeletionCleanerName() string { return "organization" }

// CleanAccountDeletion closes the deleted account's personal space inside the deletion
// transaction. Nobody else can be a member, so its mail is treated like that of a member who left:
// connected accounts stop syncing and the copies stay readable by nobody.
func (s *service) CleanAccountDeletion(ctx context.Context, userID uint) error {
	closed, err := s.repo.ClosePersonal(ctx, userID, s.now())
	if err != nil {
		return fmt.Errorf("close personal space: %w", err)
	}
	if closed != nil {
		s.publish(ctx, domain.NewOrganizationMemberRemovedEvent(closed.OrganizationID, closed.UserID, closed.ID, s.now()))
	}
	return nil
}

// EnsurePersonal finds or creates the personal space. The account row lock serializes concurrent
// first visits, so two tabs get the same space.
func (r *repository) EnsurePersonal(ctx context.Context, organization *domain.Organization) (*domain.OrganizationMembership, bool, error) {
	db, err := r.withContext(ctx)
	if err != nil {
		return nil, false, err
	}
	if organization == nil || organization.ID != 0 || organization.CreatedBy == 0 || !organization.IsPersonal() ||
		!validOrganizationName(organization.Name) || !validOrganizationSlug(organization.Slug) {
		return nil, false, domain.ErrInvalidInput
	}
	var membership OrganizationMembershipPO
	created := false
	err = db.Transaction(func(tx *gorm.DB) error {
		if _, userErr := findUndeletedUserForUpdate(tx, organization.CreatedBy); userErr != nil {
			if errors.Is(userErr, gorm.ErrRecordNotFound) {
				return domain.ErrUserNotFound
			}
			return userErr
		}
		findErr := personalMemberships(tx, organization.CreatedBy).Preload("Organization").Take(&membership).Error
		if findErr == nil || !errors.Is(findErr, gorm.ErrRecordNotFound) {
			return findErr
		}
		organizationPO := newOrganizationPO(organization)
		if createErr := tx.Omit(clause.Associations).Create(organizationPO).Error; createErr != nil {
			return createErr
		}
		membership = OrganizationMembershipPO{
			OrganizationID: organizationPO.ID, UserID: organization.CreatedBy, Role: string(domain.OrganizationRoleOwner),
		}
		if createErr := tx.Omit(clause.Associations).Create(&membership).Error; createErr != nil {
			return createErr
		}
		membership.Organization = *organizationPO
		created = true
		return nil
	})
	if err != nil {
		return nil, false, err
	}
	return membership.toDomain(), created, nil
}

// ClosePersonal removes the owner from their personal space and suspends it; nil without one.
func (r *repository) ClosePersonal(ctx context.Context, userID uint, now time.Time) (*domain.OrganizationMembership, error) {
	db, err := r.withContext(ctx)
	if err != nil {
		return nil, err
	}
	if userID == 0 {
		return nil, domain.ErrInvalidInput
	}
	var membership OrganizationMembershipPO
	err = db.Transaction(func(tx *gorm.DB) error {
		if findErr := personalMemberships(tx, userID).Preload("Organization").Take(&membership).Error; findErr != nil {
			return findErr
		}
		if updateErr := tx.Model(&OrganizationPO{}).Where("id = ?", membership.OrganizationID).
			Updates(map[string]any{"suspended_at": now, "suspension_reason": closedPersonalReason, "updated_at": now}).Error; updateErr != nil {
			return updateErr
		}
		return tx.Delete(&OrganizationMembershipPO{}, membership.ID).Error
	})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return membership.toDomain(), nil
}

func personalMemberships(tx *gorm.DB, userID uint) *gorm.DB {
	return tx.Where("user_id = ? AND organization_id IN (?)", userID,
		tx.Session(&gorm.Session{NewDB: true}).Model(&OrganizationPO{}).Select("id").
			Where("created_by = ? AND kind = ?", userID, domain.OrganizationKindPersonal))
}
