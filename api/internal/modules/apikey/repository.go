package apikey

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"github.com/fastagi/zmail/api/internal/domain"
)

type repository struct {
	db *gorm.DB
}

// NewRepository creates a new repository instance.
func NewRepository(db *gorm.DB) *repository {
	return &repository{db: db}
}

func (r *repository) withContext(ctx context.Context) (*gorm.DB, error) {
	if r == nil || r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	return r.db.WithContext(ctx), nil
}

func (r *repository) Create(ctx context.Context, key *domain.APIKey) error {
	db, err := r.withContext(ctx)
	if err != nil {
		return err
	}
	po, err := newAPIKeyPO(key)
	if err != nil {
		return err
	}
	if err := db.Create(po).Error; err != nil {
		return err
	}

	key.ID = po.ID
	key.CreatedAt = po.CreatedAt
	key.UpdatedAt = po.UpdatedAt
	return nil
}

func (r *repository) Revoke(
	ctx context.Context,
	userID, id uint,
	revokedAt time.Time,
) (bool, error) {
	db, err := r.withContext(ctx)
	if err != nil {
		return false, err
	}

	result := db.Model(&APIKeyPO{}).
		Where("id = ? AND user_id = ? AND revoked_at IS NULL", id, userID).
		Updates(map[string]any{
			"revoked_at": revokedAt,
			"updated_at": revokedAt,
		})
	if result.Error != nil {
		return false, result.Error
	}
	if result.RowsAffected == 1 {
		return true, nil
	}

	var existing APIKeyPO
	err = db.Select("id", "revoked_at").
		Where("id = ? AND user_id = ?", id, userID).
		First(&existing).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, domain.ErrAPIKeyNotFound
	}
	if err != nil {
		return false, err
	}
	return false, nil
}

func (r *repository) RecordUse(
	ctx context.Context,
	id uint,
	usedAt, staleBefore time.Time,
) error {
	db, err := r.withContext(ctx)
	if err != nil {
		return err
	}
	return db.Model(&APIKeyPO{}).
		Where("id = ? AND revoked_at IS NULL", id).
		Where("expires_at IS NULL OR expires_at > ?", usedAt).
		Where("last_used_at IS NULL OR last_used_at <= ?", staleBefore).
		UpdateColumn("last_used_at", usedAt).Error
}

func (r *repository) FindByUserID(ctx context.Context, userID uint, page, pageSize int) ([]*domain.APIKey, int64, error) {
	db, dbErr := r.withContext(ctx)
	if dbErr != nil {
		return nil, 0, dbErr
	}
	var (
		items []*APIKeyPO
		total int64
	)

	offset := (page - 1) * pageSize
	query := db.Model(&APIKeyPO{}).Where("user_id = ?", userID)

	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	if err := query.Order("id DESC").Offset(offset).Limit(pageSize).Find(&items).Error; err != nil {
		return nil, 0, err
	}

	keys, err := toDomainList(items)
	if err != nil {
		return nil, 0, err
	}
	return keys, total, nil
}

type apiKeyWithOwnerRow struct {
	APIKeyPO
	OwnerUserID    *uint      `gorm:"column:owner_user_id"`
	OwnerStatus    *int       `gorm:"column:owner_status"`
	OwnerDeletedAt *time.Time `gorm:"column:owner_deleted_at"`
}

func (r *repository) FindByHash(ctx context.Context, hash string) (*domain.APIKey, error) {
	db, err := r.withContext(ctx)
	if err != nil {
		return nil, err
	}
	var row apiKeyWithOwnerRow
	err = db.
		Table("api_keys").
		Select(`
			api_keys.id,
			api_keys.created_at,
			api_keys.updated_at,
			api_keys.deleted_at,
			api_keys.user_id,
			api_keys.name,
			api_keys.key_prefix,
			api_keys.key_hash,
			api_keys.scopes,
			api_keys.mode,
			api_keys.last_used_at,
			api_keys.expires_at,
			api_keys.revoked_at,
			api_keys.organization_id,
			api_keys.sending_domains,
			users.id AS owner_user_id,
			users.status AS owner_status,
			users.deleted_at AS owner_deleted_at
		`).
		Joins("LEFT JOIN users ON users.id = api_keys.user_id").
		Where("api_keys.key_hash = ? AND api_keys.deleted_at IS NULL", hash).
		Take(&row).Error
	if err != nil {
		return nil, err
	}
	if row.RevokedAt != nil {
		return row.toDomain()
	}
	if row.OwnerUserID == nil || row.OwnerDeletedAt != nil {
		return nil, domain.ErrAPIKeyInvalid
	}
	if row.OwnerStatus == nil || *row.OwnerStatus != int(domain.UserStatusActive) {
		return nil, domain.ErrAccountDisabled
	}
	return row.toDomain()
}
