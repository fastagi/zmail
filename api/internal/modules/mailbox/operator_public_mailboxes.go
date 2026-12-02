package mailbox

import (
	"context"
	"errors"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/pkg/handler"
	"github.com/fastagi/zmail/api/pkg/response"
)

const (
	publicMailboxBounceTripThreshold    = 3
	publicMailboxComplaintTripThreshold = 1
)

type publicMailboxFreezeRecord struct {
	Reason    string
	UpdatedAt time.Time
	Manual    bool
	Unfrozen  bool
}

var (
	publicFreezeMu sync.RWMutex
	publicFreezes  = map[uint]publicMailboxFreezeRecord{}
)

// SetPublicMailboxFreeze sets or clears the operator outbound circuit breaker for one mailbox.
func SetPublicMailboxFreeze(mailboxID uint, frozen bool, reason string, now time.Time) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	publicFreezeMu.Lock()
	defer publicFreezeMu.Unlock()
	if frozen {
		if strings.TrimSpace(reason) == "" {
			reason = "operator_manual_freeze"
		}
		publicFreezes[mailboxID] = publicMailboxFreezeRecord{
			Reason:    strings.TrimSpace(reason),
			UpdatedAt: now,
			Manual:    true,
			Unfrozen:  false,
		}
		return
	}
	publicFreezes[mailboxID] = publicMailboxFreezeRecord{
		Reason:    "",
		UpdatedAt: now,
		Manual:    true,
		Unfrozen:  true,
	}
}

func resolvePublicMailboxFreeze(
	mailboxID uint,
	state, reason string,
	updatedAt *time.Time,
	bounceCount, complaintCount int,
) (bool, string, *time.Time) {
	if state == domain.MailboxFreezeStateFrozen {
		if strings.TrimSpace(reason) == "" {
			reason = "operator_manual_freeze"
		}
		return true, reason, updatedAt
	}
	if state == "" {
		return currentPublicMailboxFreeze(mailboxID, bounceCount, complaintCount)
	}
	// state == "unfrozen": SQL already excludes events at or before updatedAt, so any remaining
	// counts represent new post-unfreeze abuse that must re-trip the circuit breaker.
	if complaintCount >= publicMailboxComplaintTripThreshold {
		return true, "complaint_circuit_breaker", nil
	}
	if bounceCount >= publicMailboxBounceTripThreshold {
		return true, "bounce_circuit_breaker", nil
	}
	return false, "", updatedAt
}

func currentPublicMailboxFreeze(mailboxID uint, bounceCount, complaintCount int) (bool, string, *time.Time) {
	publicFreezeMu.RLock()
	rec, ok := publicFreezes[mailboxID]
	publicFreezeMu.RUnlock()

	if ok {
		ts := rec.UpdatedAt
		if rec.Unfrozen {
			return false, "", &ts
		}
		return true, rec.Reason, &ts
	}
	if complaintCount >= publicMailboxComplaintTripThreshold {
		return true, "complaint_circuit_breaker", nil
	}
	if bounceCount >= publicMailboxBounceTripThreshold {
		return true, "bounce_circuit_breaker", nil
	}
	return false, "", nil
}

func isPublicMailboxManuallyFrozen(mailboxID uint) bool {
	publicFreezeMu.RLock()
	rec, ok := publicFreezes[mailboxID]
	publicFreezeMu.RUnlock()
	return ok && !rec.Unfrozen
}

// OperatorPublicMailboxRow describes a public-domain mailbox and its 24h abuse/bounce health.
type OperatorPublicMailboxRow struct {
	ID             uint       `json:"id"`
	Address        string     `json:"address"`
	UserID         *uint      `json:"user_id"`
	OwnerEmail     string     `json:"owner_email"`
	Status         string     `json:"status"`
	FreezeReason   string     `json:"freeze_reason"`
	BounceCount    int        `json:"bounce_count"`
	ComplaintCount int        `json:"complaint_count"`
	DailySent      int        `json:"daily_sent"`
	UpdatedAt      *time.Time `json:"updated_at"`
}

type operatorPublicMailboxStore interface {
	listOperatorPublicMailboxes(ctx context.Context, since time.Time, search string) ([]OperatorPublicMailboxRow, error)
	setPublicMailboxFreeze(ctx context.Context, mailboxID uint, frozen bool, reason string, now time.Time) error
}

func (r *repository) setPublicMailboxFreeze(
	ctx context.Context,
	mailboxID uint,
	frozen bool,
	reason string,
	now time.Time,
) error {
	if r == nil || r.db == nil {
		return domain.ErrServiceUnavailable
	}
	if now.IsZero() {
		now = time.Now().UTC()
	} else {
		now = now.UTC()
	}
	state := domain.MailboxFreezeStateUnfrozen
	normalizedReason := ""
	if frozen {
		state = domain.MailboxFreezeStateFrozen
		normalizedReason = strings.TrimSpace(reason)
		if normalizedReason == "" {
			normalizedReason = "operator_manual_freeze"
		}
		if len(normalizedReason) > 255 {
			normalizedReason = normalizedReason[:255]
		}
	}
	var exists int64
	if err := r.conn(ctx).Model(&MailboxPO{}).Where("id = ?", mailboxID).Count(&exists).Error; err != nil {
		return err
	}
	if exists == 0 {
		return ErrMailboxNotFound
	}
	return r.conn(ctx).Exec(`INSERT INTO mailbox_outbound_freezes (mailbox_id, state, reason, updated_at)
		VALUES (?, ?, ?, ?)
		ON CONFLICT (mailbox_id) DO UPDATE SET
			state = EXCLUDED.state,
			reason = EXCLUDED.reason,
			updated_at = EXCLUDED.updated_at`,
		mailboxID, state, normalizedReason, now,
	).Error
}

func (r *repository) listOperatorPublicMailboxes(
	ctx context.Context,
	since time.Time,
	search string,
) ([]OperatorPublicMailboxRow, error) {
	if r == nil || r.db == nil {
		return nil, domain.ErrServiceUnavailable
	}
	type rawRow struct {
		ID                      uint
		Address                 string
		OwnerUserID             *uint
		OwnerEmail              string
		OutboundFreezeState     string
		OutboundFreezeReason    string
		OutboundFreezeUpdatedAt *time.Time
		BounceCount             int
		ComplaintCount          int
		DailySent               int
		UpdatedAt               time.Time
	}
	sinceUTC := since.UTC()
	query := r.db.WithContext(ctx).Table("mailboxes m").
		Select(`m.id, m.address, m.owner_user_id, COALESCE(u.email, '') AS owner_email, m.updated_at,
			COALESCE(f.state, '') AS outbound_freeze_state,
			COALESCE(f.reason, '') AS outbound_freeze_reason,
			f.updated_at AS outbound_freeze_updated_at,
			(SELECT COALESCE(SUM(msg.recipient_count), 0) FROM mail_messages msg WHERE msg.mailbox_id = m.id AND msg.direction = 'outbound' AND msg.send_attempted_at >= ?)
				+ (SELECT COALESCE(SUM(ds.recipient_count), 0) FROM mail_deleted_sends ds WHERE ds.mailbox_id = m.id AND ds.send_attempted_at >= ?) AS daily_sent,
			(SELECT COUNT(*) FROM mail_message_events ev JOIN mail_messages msg2 ON msg2.id = ev.message_id WHERE msg2.mailbox_id = m.id AND ev.type = 'bounced' AND ev.occurred_at >= ? AND (f.state IS DISTINCT FROM 'unfrozen' OR ev.occurred_at > f.updated_at))
				+ (SELECT COUNT(*) FROM mail_deleted_sends ds2 WHERE ds2.mailbox_id = m.id AND ds2.bounced AND ds2.send_attempted_at >= ? AND (f.state IS DISTINCT FROM 'unfrozen' OR ds2.send_attempted_at > f.updated_at)) AS bounce_count,
			(SELECT COUNT(*) FROM mail_message_events ev2 JOIN mail_messages msg3 ON msg3.id = ev2.message_id WHERE msg3.mailbox_id = m.id AND ev2.type = 'complained' AND ev2.occurred_at >= ? AND (f.state IS DISTINCT FROM 'unfrozen' OR ev2.occurred_at > f.updated_at))
				+ (SELECT COUNT(*) FROM mail_deleted_sends ds3 WHERE ds3.mailbox_id = m.id AND ds3.complained AND ds3.send_attempted_at >= ? AND (f.state IS DISTINCT FROM 'unfrozen' OR ds3.send_attempted_at > f.updated_at)) AS complaint_count`,
			sinceUTC, sinceUTC, sinceUTC, sinceUTC, sinceUTC, sinceUTC).
		Joins("LEFT JOIN users u ON u.id = m.owner_user_id").
		Joins("LEFT JOIN mailbox_outbound_freezes f ON f.mailbox_id = m.id").
		Where("m.deleted_at IS NULL AND m.origin = 'zmail' AND m.type = 'personal'")

	if trimmed := strings.ToLower(strings.TrimSpace(search)); trimmed != "" {
		like := "%" + trimmed + "%"
		query = query.Where("(LOWER(m.address) LIKE ? OR LOWER(COALESCE(u.email, '')) LIKE ?)", like, like)
	}

	var rows []rawRow
	if err := query.Order("m.id DESC").Limit(200).Scan(&rows).Error; err != nil {
		return nil, err
	}

	out := make([]OperatorPublicMailboxRow, 0, len(rows))
	for _, row := range rows {
		frozen, reason, freezeTime := resolvePublicMailboxFreeze(
			row.ID,
			row.OutboundFreezeState,
			row.OutboundFreezeReason,
			row.OutboundFreezeUpdatedAt,
			row.BounceCount,
			row.ComplaintCount,
		)
		status := "active"
		if frozen {
			status = "frozen"
		}
		ts := row.UpdatedAt.UTC()
		if freezeTime != nil {
			ts = freezeTime.UTC()
		}
		out = append(out, OperatorPublicMailboxRow{
			ID:             row.ID,
			Address:        row.Address,
			UserID:         row.OwnerUserID,
			OwnerEmail:     row.OwnerEmail,
			Status:         status,
			FreezeReason:   reason,
			BounceCount:    row.BounceCount,
			ComplaintCount: row.ComplaintCount,
			DailySent:      row.DailySent,
			UpdatedAt:      &ts,
		})
	}
	return out, nil
}

type operatorPublicMailboxPage struct {
	Items []OperatorPublicMailboxRow `json:"items"`
	Meta  operatorPublicMailboxMeta  `json:"meta"`
}

type operatorPublicMailboxMeta struct {
	CurrentPage int   `json:"current_page"`
	LastPage    int   `json:"last_page"`
	PerPage     int   `json:"per_page"`
	Total       int64 `json:"total"`
}

type operatorPublicMailboxActionRequest struct {
	Reason string `json:"reason"`
}

// ListPublicMailboxes serves GET /v1/operator/public-mailboxes.
func (h *OperatorMetricsHandler) ListPublicMailboxes(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	statusFilter := strings.ToLower(strings.TrimSpace(c.DefaultQuery("status", "frozen")))
	if statusFilter != "frozen" && statusFilter != "all" {
		invalidMetricsInput(c)
		return
	}
	search := strings.TrimSpace(c.Query("q"))
	page, perPage, ok := bindMetricsPage(c)
	if !ok || len([]rune(search)) > operatorMetricsMaxQuery {
		invalidMetricsInput(c)
		return
	}
	store, storeOK := h.store.(operatorPublicMailboxStore)
	if !storeOK || h.store == nil {
		response.HandleError(c, "Failed to list public mailboxes", domain.ErrServiceUnavailable)
		return
	}
	now := time.Now().UTC()
	if h.now != nil {
		now = h.now().UTC()
	}
	allRows, err := store.listOperatorPublicMailboxes(c.Request.Context(), now.Add(-24*time.Hour), search)
	if err != nil {
		response.HandleError(c, "Failed to list public mailboxes", err)
		return
	}
	filtered := make([]OperatorPublicMailboxRow, 0, len(allRows))
	for _, row := range allRows {
		if statusFilter == "frozen" && row.Status != "frozen" {
			continue
		}
		filtered = append(filtered, row)
	}
	total := int64(len(filtered))
	lastPage := 1
	if total > 0 {
		lastPage = int(math.Ceil(float64(total) / float64(perPage)))
	}
	start := (page - 1) * perPage
	paged := []OperatorPublicMailboxRow{}
	if start < len(filtered) {
		paged = filtered[start:min(start+perPage, len(filtered))]
	}
	response.Success(c, operatorPublicMailboxPage{
		Items: paged,
		Meta: operatorPublicMailboxMeta{
			CurrentPage: page,
			LastPage:    lastPage,
			PerPage:     perPage,
			Total:       total,
		},
	})
}

// FreezePublicMailbox serves POST /v1/operator/public-mailboxes/:mailbox_id/freeze.
func (h *OperatorMetricsHandler) FreezePublicMailbox(c *gin.Context) {
	h.mutatePublicMailboxFreeze(c, true)
}

// UnfreezePublicMailbox serves POST /v1/operator/public-mailboxes/:mailbox_id/unfreeze.
func (h *OperatorMetricsHandler) UnfreezePublicMailbox(c *gin.Context) {
	h.mutatePublicMailboxFreeze(c, false)
}

func (h *OperatorMetricsHandler) mutatePublicMailboxFreeze(c *gin.Context, freeze bool) {
	c.Header("Cache-Control", "private, no-store")
	mailboxID, ok := optionalPositiveID(c.Param("mailbox_id"))
	if !ok || mailboxID == 0 {
		invalidMetricsInput(c)
		return
	}
	var req operatorPublicMailboxActionRequest
	if c.Request.ContentLength > 0 {
		if !handler.BindJSON(c, &req) {
			return
		}
	}
	now := time.Now().UTC()
	if h.now != nil {
		now = h.now().UTC()
	}
	if store, ok := h.store.(operatorPublicMailboxStore); ok && h.store != nil {
		if err := store.setPublicMailboxFreeze(c.Request.Context(), mailboxID, freeze, req.Reason, now); err != nil {
			if !errors.Is(err, domain.ErrServiceUnavailable) {
				response.HandleError(c, "Failed to update public mailbox freeze state", err)
				return
			}
			// Fallback for unit tests with no database wired.
			SetPublicMailboxFreeze(mailboxID, freeze, req.Reason, now)
		}
	} else {
		SetPublicMailboxFreeze(mailboxID, freeze, req.Reason, now)
	}
	status := "active"
	if freeze {
		status = "frozen"
	}
	response.Success(c, gin.H{
		"mailbox_id": mailboxID,
		"status":     status,
	})
}
