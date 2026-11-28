package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func TestAnomalyRecorderFiltersAndCaps(t *testing.T) {
	gin.SetMode(gin.TestMode)
	rec := NewAnomalyRecorder(3)
	now := time.Date(2027, 1, 2, 12, 0, 0, 0, time.UTC)

	// Fast 200 OK is ignored.
	rec.Record(HTTPAnomaly{
		Method:     http.MethodGet,
		Path:       "/v1/health",
		StatusCode: http.StatusOK,
		LatencyMs:  50,
		CreatedAt:  now,
	})
	if items, total, _ := rec.Query(AnomalyQuery{Now: now}); total != 0 || len(items) != 0 {
		t.Fatalf("expected 200 fast request to be ignored, got total=%d", total)
	}

	rec.Record(HTTPAnomaly{
		ID:         "old-1",
		Method:     http.MethodGet,
		Path:       "/v1/expired",
		StatusCode: http.StatusInternalServerError,
		LatencyMs:  100,
		CreatedAt:  now.Add(-25 * time.Hour),
	})
	rec.Record(HTTPAnomaly{
		ID:         "a-429",
		Method:     http.MethodPost,
		Path:       "/v1/mail-ai-chat",
		StatusCode: http.StatusTooManyRequests,
		ErrorCode:  "COMMON.RATE_LIMITED",
		LatencyMs:  40,
		RequestID:  "req-429",
		CreatedAt:  now.Add(-2 * time.Minute),
	})
	rec.Record(HTTPAnomaly{
		ID:         "a-slow",
		Method:     http.MethodGet,
		Path:       "/v1/inbox-messages",
		StatusCode: http.StatusOK,
		LatencyMs:  2400,
		RequestID:  "req-slow",
		CreatedAt:  now.Add(-1 * time.Minute),
	})
	rec.Record(HTTPAnomaly{
		ID:         "a-500",
		Method:     http.MethodPost,
		Path:       "/v1/mailboxes/1/messages",
		StatusCode: http.StatusBadGateway,
		ErrorCode:  "MAILBOX.UPSTREAM_FAILED",
		LatencyMs:  300,
		RequestID:  "req-502",
		CreatedAt:  now,
	})

	items, total, summary := rec.Query(AnomalyQuery{StatusGroup: "all", Now: now})
	if total != 3 || len(items) != 3 {
		t.Fatalf("expected ring buffer cap=3, got total=%d len=%d", total, len(items))
	}
	if items[0].ID != "a-500" || items[1].ID != "a-slow" || items[2].ID != "a-429" {
		t.Fatalf("unexpected newest-first order: %+v", items)
	}
	if summary.ServerErrors24h != 1 || summary.RateLimited24h != 1 || summary.SlowRequests24h != 1 {
		t.Fatalf("unexpected summary counts: %+v", summary)
	}

	slowOnly, slowTotal, _ := rec.Query(AnomalyQuery{StatusGroup: "slow", Now: now})
	if slowTotal != 1 || slowOnly[0].ID != "a-slow" {
		t.Fatalf("expected 1 slow anomaly, got %+v", slowOnly)
	}

	searched, searchTotal, _ := rec.Query(AnomalyQuery{Search: "req-429", Now: now})
	if searchTotal != 1 || searched[0].ID != "a-429" {
		t.Fatalf("expected search by request_id to match a-429, got %+v", searched)
	}

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/v1/mail-briefing", nil)
	c.Status(http.StatusInternalServerError)
	rec.RecordFromContext(c, 15*time.Millisecond)
	afterCtx, _, _ := rec.Query(AnomalyQuery{StatusGroup: "5xx", Now: time.Now().UTC()})
	if len(afterCtx) == 0 {
		t.Fatalf("expected RecordFromContext to capture 500 response")
	}
}
