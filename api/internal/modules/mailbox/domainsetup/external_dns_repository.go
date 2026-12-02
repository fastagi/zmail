package domainsetup

import (
	"context"
	"errors"
	"strings"
	"time"

	"golang.org/x/net/publicsuffix"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/fastagi/zmail/api/internal/domain"
)

// fastbuild:bounded-list max=100 reason=at most one row per organization claims the same domain name
func (r *Repository) ListDomainsByName(ctx context.Context, name string) ([]*domain.MailDomain, error) {
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	var rows []MailDomainPO
	if err := r.conn(ctx).
		Where("name = ?", strings.ToLower(name)).
		Order("CASE WHEN status = 'verified' THEN 0 ELSE 1 END, id ASC").
		Limit(100).Find(&rows).Error; err != nil {
		return nil, err
	}
	domains := make([]*domain.MailDomain, 0, len(rows))
	for i := range rows {
		domains = append(domains, rows[i].toDomain())
	}
	return domains, nil
}

// fastbuild:bounded-list max=100 reason=verified domains sharing one apex are bounded by per-organization domain limits
func (r *Repository) ListVerifiedDomainsByApex(ctx context.Context, apex string) ([]*domain.MailDomain, error) {
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	apex = strings.ToLower(apex)
	var rows []MailDomainPO
	if err := r.conn(ctx).
		Where("status = ? AND (name = ? OR name LIKE ?)",
			string(domain.MailDomainStatusVerified), apex, "%."+escapeLike(apex)).
		Order("id asc").Limit(100).Find(&rows).Error; err != nil {
		return nil, err
	}
	domains := make([]*domain.MailDomain, 0, len(rows))
	for i := range rows {
		domains = append(domains, rows[i].toDomain())
	}
	return domains, nil
}

func (r *Repository) HasCrossOrgHierarchyConflict(ctx context.Context, organizationID uint, name string) (bool, error) {
	if r.db == nil {
		return false, domain.ErrServiceUnavailable
	}
	return hasCrossOrgHierarchyConflictTx(r.conn(ctx), organizationID, strings.ToLower(strings.TrimSuffix(strings.TrimSpace(name), ".")))
}

func hasCrossOrgHierarchyConflictTx(tx *gorm.DB, organizationID uint, lowerName string) (bool, error) {
	ancestors := domainAncestors(lowerName)
	query := tx.Model(&MailDomainPO{}).
		Select("id").
		Where("organization_id <> ? AND (status = ? OR verified_at IS NOT NULL)",
			organizationID, string(domain.MailDomainStatusVerified))
	if len(ancestors) > 0 {
		query = query.Where("name = ? OR name LIKE ? OR name IN ?", lowerName, "%."+escapeLike(lowerName), ancestors)
	} else {
		query = query.Where("name = ? OR name LIKE ?", lowerName, "%."+escapeLike(lowerName))
	}
	var id uint
	err := query.Limit(1).Take(&id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

func hasCrossOrgCloudflareConflictTx(tx *gorm.DB, organizationID uint, lowerName string) (bool, error) {
	ancestors := domainAncestors(lowerName)
	query := tx.Model(&MailDomainPO{}).
		Select("id").
		Where("organization_id <> ? AND (status = ? OR verified_at IS NOT NULL)",
			organizationID, string(domain.MailDomainStatusVerified))
	sesMode := string(domain.MailDomainDNSModeExternalDNSSES)
	if len(ancestors) > 0 {
		query = query.Where("name = ? OR (dns_mode = ? AND (name LIKE ? OR name IN ?))",
			lowerName, sesMode, "%."+escapeLike(lowerName), ancestors)
	} else {
		query = query.Where("name = ? OR (dns_mode = ? AND name LIKE ?)",
			lowerName, sesMode, "%."+escapeLike(lowerName))
	}
	var id uint
	err := query.Limit(1).Take(&id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

func apexLockKey(name, zoneName string) string {
	lower := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(name), "."))
	if apex, err := publicsuffix.EffectiveTLDPlusOne(lower); err == nil && apex != "" {
		return apex
	}
	if z := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(zoneName), ".")); z != "" {
		return z
	}
	return lower
}

func (r *Repository) ListPendingExternalDNSDomains(ctx context.Context, limit int) ([]*domain.MailDomain, error) {
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	if limit <= 0 {
		return nil, nil
	}
	var rows []MailDomainPO
	if err := r.conn(ctx).
		Where("dns_mode = ? AND status = ?",
			string(domain.MailDomainDNSModeExternalDNSSES), string(domain.MailDomainStatusPending)).
		Order("checked_at ASC NULLS FIRST, id ASC").
		Limit(limit).Find(&rows).Error; err != nil {
		return nil, err
	}
	domains := make([]*domain.MailDomain, 0, len(rows))
	for i := range rows {
		domains = append(domains, rows[i].toDomain())
	}
	return domains, nil
}

func (r *Repository) ListVerifiedExternalDNSDomainsForAudit(ctx context.Context, checkedBefore time.Time, limit int) ([]*domain.MailDomain, error) {
	if r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	if limit <= 0 {
		return nil, nil
	}
	var rows []MailDomainPO
	if err := r.conn(ctx).
		Where("dns_mode = ? AND status = ? AND (checked_at IS NULL OR checked_at < ?)",
			string(domain.MailDomainDNSModeExternalDNSSES), string(domain.MailDomainStatusVerified), checkedBefore).
		Order("checked_at ASC NULLS FIRST, id ASC").
		Limit(limit).Find(&rows).Error; err != nil {
		return nil, err
	}
	domains := make([]*domain.MailDomain, 0, len(rows))
	for i := range rows {
		domains = append(domains, rows[i].toDomain())
	}
	return domains, nil
}

// UpdatePendingDomain stores a check result only while the row is still pending so a stale poll
// cannot regress a concurrently verified domain or clear verified_at.
func (r *Repository) UpdatePendingDomain(ctx context.Context, mailDomain *domain.MailDomain) (bool, error) {
	if r.db == nil {
		return false, domain.ErrServiceUnavailable
	}
	po, err := mailDomainPO(mailDomain)
	if err != nil {
		return false, err
	}
	result := r.conn(ctx).Model(&MailDomainPO{}).
		Where("id = ? AND organization_id = ? AND status = ?",
			mailDomain.ID, mailDomain.OrganizationID, string(domain.MailDomainStatusPending)).
		Updates(map[string]any{
			"sending_tag":     po.SendingTag,
			"ses_dkim_tokens": po.SESDKIMTokens,
			"ses_region":      po.SESRegion,
			"status":          po.Status,
			"records":         po.Records,
			"last_error":      po.LastError,
			"last_error_code": po.LastErrorCode,
			"checked_at":      po.CheckedAt,
			"verified_at":     gorm.Expr("COALESCE(verified_at, ?)", po.VerifiedAt),
			"updated_at":      time.Now(),
		})
	if result.Error != nil {
		if isUniqueViolation(result.Error) {
			return false, r.errs.DomainTaken
		}
		return false, result.Error
	}
	return result.RowsAffected > 0, nil
}

// VerifyDomain atomically marks a domain verified under idx_mail_domains_verified_name and deletes
// competing never-verified pending claims held by other organizations.
func (r *Repository) VerifyDomain(ctx context.Context, mailDomain *domain.MailDomain) error {
	if r.db == nil {
		return domain.ErrServiceUnavailable
	}
	po, err := mailDomainPO(mailDomain)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	if po.VerifiedAt == nil {
		po.VerifiedAt = &now
	}
	po.Status = string(domain.MailDomainStatusVerified)
	po.LastError = ""
	po.LastErrorCode = ""
	return r.conn(ctx).Transaction(func(tx *gorm.DB) error {
		apex := apexLockKey(po.Name, po.ZoneName)
		if err := tx.Exec(`SELECT pg_advisory_xact_lock(hashtext('mail_domain_apex'), hashtext(?))`, apex).Error; err != nil {
			return err
		}
		var conflict bool
		var err error
		if po.DNSMode == string(domain.MailDomainDNSModeExternalDNSSES) {
			conflict, err = hasCrossOrgHierarchyConflictTx(tx, mailDomain.OrganizationID, po.Name)
		} else {
			conflict, err = hasCrossOrgCloudflareConflictTx(tx, mailDomain.OrganizationID, po.Name)
		}
		if err != nil {
			return err
		}
		if conflict {
			return r.errs.DomainTaken
		}
		result := tx.Model(&MailDomainPO{}).
			Where("id = ? AND organization_id = ?", mailDomain.ID, mailDomain.OrganizationID).
			Updates(map[string]any{
				"sending_tag":     po.SendingTag,
				"ses_dkim_tokens": po.SESDKIMTokens,
				"ses_region":      po.SESRegion,
				"status":          po.Status,
				"records":         po.Records,
				"last_error":      po.LastError,
				"last_error_code": po.LastErrorCode,
				"checked_at":      po.CheckedAt,
				"verified_at":     gorm.Expr("COALESCE(verified_at, ?)", po.VerifiedAt),
				"updated_at":      now,
			})
		if result.Error != nil {
			if isUniqueViolation(result.Error) {
				return r.errs.DomainTaken
			}
			return result.Error
		}
		if result.RowsAffected == 0 {
			return r.errs.DomainNotFound
		}
		ancestors := domainAncestors(po.Name)
		query := tx.Where("organization_id <> ? AND status = ? AND verified_at IS NULL",
			mailDomain.OrganizationID, string(domain.MailDomainStatusPending))
		if po.DNSMode == string(domain.MailDomainDNSModeExternalDNSSES) {
			if len(ancestors) > 0 {
				query = query.Where("name = ? OR name LIKE ? OR name IN ?", po.Name, "%."+escapeLike(po.Name), ancestors)
			} else {
				query = query.Where("name = ? OR name LIKE ?", po.Name, "%."+escapeLike(po.Name))
			}
		} else {
			sesMode := string(domain.MailDomainDNSModeExternalDNSSES)
			if len(ancestors) > 0 {
				query = query.Where("name = ? OR (dns_mode = ? AND (name LIKE ? OR name IN ?))",
					po.Name, sesMode, "%."+escapeLike(po.Name), ancestors)
			} else {
				query = query.Where("name = ? OR (dns_mode = ? AND name LIKE ?)",
					po.Name, sesMode, "%."+escapeLike(po.Name))
			}
		}
		if err := query.Delete(&MailDomainPO{}).Error; err != nil {
			return err
		}
		mailDomain.Status = domain.MailDomainStatusVerified
		mailDomain.VerifiedAt = po.VerifiedAt
		mailDomain.LastError = ""
		mailDomain.LastErrorCode = ""
		return nil
	})
}

// DeletePendingExternalDNSDomain atomically removes a never-verified pending external_dns_ses row
// under a row lock so expiry or superseded-claim cleanup cannot delete a concurrently verified domain.
func (r *Repository) DeletePendingExternalDNSDomain(ctx context.Context, organizationID, id uint) (bool, error) {
	if r.db == nil {
		return false, domain.ErrServiceUnavailable
	}
	deleted := false
	err := r.conn(ctx).Transaction(func(tx *gorm.DB) error {
		var po MailDomainPO
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND organization_id = ? AND dns_mode = ? AND status = ? AND verified_at IS NULL",
				id, organizationID, string(domain.MailDomainDNSModeExternalDNSSES), string(domain.MailDomainStatusPending)).
			First(&po).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		var used int64
		if err := tx.Model(&mailboxRow{}).
			Where("organization_id = ? AND address LIKE ? AND origin = ?",
				organizationID, "%@"+escapeLike(po.Name), string(domain.MailboxOriginZmail)).
			Count(&used).Error; err != nil {
			return err
		}
		if used > 0 {
			return r.errs.DomainInUse
		}
		if err := tx.Table("mail_templates").
			Where("organization_id = ? AND from_address LIKE ?", organizationID, "%@"+escapeLike(po.Name)).
			Count(&used).Error; err != nil {
			return err
		}
		if used > 0 {
			return r.errs.DomainInUse
		}
		if err := tx.Delete(&MailDomainPO{}, po.ID).Error; err != nil {
			return err
		}
		deleted = true
		return nil
	})
	return deleted, err
}

// domainAncestors returns proper ancestor domain names of name (for example "b.example.com" and
// "example.com" for "a.b.example.com").
func domainAncestors(name string) []string {
	var ancestors []string
	rest := strings.ToLower(strings.TrimSuffix(name, "."))
	for {
		dot := strings.IndexByte(rest, '.')
		if dot < 0 {
			break
		}
		rest = rest[dot+1:]
		if !strings.Contains(rest, ".") {
			break
		}
		ancestors = append(ancestors, rest)
	}
	return ancestors
}
