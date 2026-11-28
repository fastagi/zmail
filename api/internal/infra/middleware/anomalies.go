package middleware

import (
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"
)

const (
	// SlowRequestThreshold marks any HTTP request taking >= 2s as a slow-request anomaly.
	SlowRequestThreshold = 2 * time.Second
	// MaxRecordedAnomalies bounds memory usage of the in-process 24-hour ring buffer.
	MaxRecordedAnomalies = 2000
	anomalyWindow        = 24 * time.Hour
)

// HTTPAnomaly captures metadata for a 4xx, 429, 5xx, or slow (>2s) HTTP request.
type HTTPAnomaly struct {
	ID             string    `json:"id"`
	Method         string    `json:"method"`
	Path           string    `json:"path"`
	StatusCode     int       `json:"status_code"`
	ErrorCode      string    `json:"error_code"`
	LatencyMs      int64     `json:"latency_ms"`
	RequestID      string    `json:"request_id"`
	CreatedAt      time.Time `json:"created_at"`
	ActorType      string    `json:"actor_type"`
	UserID         *uint     `json:"user_id"`
	OrganizationID *uint     `json:"organization_id"`
	ClientIP       string    `json:"client_ip"`
	Detail         string    `json:"detail"`
}

// HTTPAnomalySummary aggregates 24-hour counts for the Admin Console KPI cards.
type HTTPAnomalySummary struct {
	ServerErrors24h int    `json:"server_errors_24h"`
	RateLimited24h  int    `json:"rate_limited_24h"`
	SlowRequests24h int    `json:"slow_requests_24h"`
	ClientErrors24h int    `json:"client_errors_24h"`
	HealthStatus    string `json:"health_status"`
}

// AnomalyQuery filters recorded HTTP anomalies.
type AnomalyQuery struct {
	StatusGroup string
	Search      string
	Page        int
	PerPage     int
	Now         time.Time
}

// AnomalyRecorder is a concurrency-safe bounded ring buffer of recent HTTP anomalies.
type AnomalyRecorder struct {
	mu      sync.RWMutex
	seq     atomic.Uint64
	entries []HTTPAnomaly
	cap     int
}

// NewAnomalyRecorder constructs a bounded HTTP anomaly recorder.
func NewAnomalyRecorder(capacity int) *AnomalyRecorder {
	if capacity <= 0 {
		capacity = MaxRecordedAnomalies
	}
	return &AnomalyRecorder{
		entries: make([]HTTPAnomaly, 0, min(capacity, 128)),
		cap:     capacity,
	}
}

// DefaultAnomalyRecorder is the shared process-wide HTTP anomaly ring buffer.
var DefaultAnomalyRecorder = NewAnomalyRecorder(MaxRecordedAnomalies)

// Record appends one HTTP anomaly entry if it represents an error (>=400) or slow request (>=2s).
func (r *AnomalyRecorder) Record(entry HTTPAnomaly) {
	if entry.StatusCode < 400 && time.Duration(entry.LatencyMs)*time.Millisecond < SlowRequestThreshold {
		return
	}
	if entry.CreatedAt.IsZero() {
		entry.CreatedAt = time.Now().UTC()
	}
	if entry.ID == "" {
		seq := r.seq.Add(1)
		entry.ID = fmt.Sprintf("anom-%d", seq)
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.entries) >= r.cap {
		copy(r.entries, r.entries[1:])
		r.entries[len(r.entries)-1] = entry
		return
	}
	r.entries = append(r.entries, entry)
}

// RecordFromContext inspects a completed Gin request and records an anomaly when status >= 400 or latency >= 2s.
func (r *AnomalyRecorder) RecordFromContext(c *gin.Context, latency time.Duration) {
	statusCode := c.Writer.Status()
	if statusCode < 400 && latency < SlowRequestThreshold {
		return
	}
	path := c.FullPath()
	if path == "" && c.Request != nil && c.Request.URL != nil {
		path = c.Request.URL.Path
	}
	if path == "" {
		path = "/"
	}
	reqID := c.GetString("request_id")
	if reqID == "" {
		reqID = c.Writer.Header().Get("X-Request-ID")
	}
	var userID *uint
	actorType := "anonymous"
	if rawUID, ok := c.Get("userID"); ok {
		if uid, valid := rawUID.(uint); valid && uid > 0 {
			u := uid
			userID = &u
			actorType = "user"
		}
	}
	errCode := c.GetString("error_code")
	if errCode == "" {
		switch {
		case statusCode == 429:
			errCode = "COMMON.RATE_LIMITED"
		case statusCode >= 500:
			errCode = "COMMON.INTERNAL"
		case statusCode == 401:
			errCode = "COMMON.UNAUTHORIZED"
		case statusCode == 403:
			errCode = "COMMON.FORBIDDEN"
		case statusCode == 404:
			errCode = "COMMON.NOT_FOUND"
		}
	}
	detail := ""
	if len(c.Errors) > 0 {
		detail = c.Errors.Last().Error()
		if len(detail) > 240 {
			detail = detail[:240]
		}
	}
	r.Record(HTTPAnomaly{
		Method:     c.Request.Method,
		Path:       path,
		StatusCode: statusCode,
		ErrorCode:  errCode,
		LatencyMs:  latency.Milliseconds(),
		RequestID:  reqID,
		CreatedAt:  time.Now().UTC(),
		ActorType:  actorType,
		UserID:     userID,
		ClientIP:   c.ClientIP(),
		Detail:     detail,
	})
}

// Query returns filtered, newest-first paged anomalies within the past 24 hours plus summary KPIs.
func (r *AnomalyRecorder) Query(q AnomalyQuery) ([]HTTPAnomaly, int64, HTTPAnomalySummary) {
	now := q.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}
	cutoff := now.Add(-anomalyWindow)
	page := max(q.Page, 1)
	perPage := q.PerPage
	if perPage <= 0 || perPage > 100 {
		perPage = 20
	}
	needle := strings.ToLower(strings.TrimSpace(q.Search))
	group := strings.ToLower(strings.TrimSpace(q.StatusGroup))

	r.mu.RLock()
	snapshot := make([]HTTPAnomaly, len(r.entries))
	copy(snapshot, r.entries)
	r.mu.RUnlock()

	var summary HTTPAnomalySummary
	filtered := make([]HTTPAnomaly, 0, len(snapshot))
	slowMs := SlowRequestThreshold.Milliseconds()

	for i := len(snapshot) - 1; i >= 0; i-- {
		item := snapshot[i]
		if item.CreatedAt.Before(cutoff) {
			continue
		}
		if item.StatusCode >= 500 {
			summary.ServerErrors24h++
		} else if item.StatusCode >= 400 {
			summary.ClientErrors24h++
			if item.StatusCode == 429 {
				summary.RateLimited24h++
			}
		}
		if item.LatencyMs >= slowMs {
			summary.SlowRequests24h++
		}
		if !matchesStatusGroup(item, group, slowMs) {
			continue
		}
		if needle != "" && !matchesAnomalySearch(item, needle) {
			continue
		}
		filtered = append(filtered, item)
	}

	switch {
	case summary.ServerErrors24h > 0:
		summary.HealthStatus = "critical"
	case summary.RateLimited24h > 0 || summary.SlowRequests24h > 0:
		summary.HealthStatus = "degraded"
	default:
		summary.HealthStatus = "healthy"
	}

	total := int64(len(filtered))
	start := (page - 1) * perPage
	if start >= len(filtered) {
		return []HTTPAnomaly{}, total, summary
	}
	end := min(start+perPage, len(filtered))
	return filtered[start:end], total, summary
}

func matchesStatusGroup(item HTTPAnomaly, group string, slowMs int64) bool {
	switch group {
	case "", "all":
		return true
	case "5xx":
		return item.StatusCode >= 500
	case "429":
		return item.StatusCode == 429
	case "4xx":
		return item.StatusCode >= 400 && item.StatusCode < 500
	case "slow":
		return item.LatencyMs >= slowMs
	default:
		return true
	}
}

func matchesAnomalySearch(item HTTPAnomaly, needle string) bool {
	return strings.Contains(strings.ToLower(item.Path), needle) ||
		strings.Contains(strings.ToLower(item.RequestID), needle) ||
		strings.Contains(strings.ToLower(item.ErrorCode), needle) ||
		strings.Contains(fmt.Sprintf("%d", item.StatusCode), needle)
}
