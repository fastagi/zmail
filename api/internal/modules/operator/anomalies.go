package operator

import (
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/infra/middleware"
	"github.com/fastagi/zmail/api/pkg/response"
)

type httpAnomaliesPageData struct {
	Items   []middleware.HTTPAnomaly      `json:"items"`
	Summary middleware.HTTPAnomalySummary `json:"summary"`
	Meta    httpAnomaliesMeta             `json:"meta"`
}

type httpAnomaliesMeta struct {
	CurrentPage int   `json:"current_page"`
	LastPage    int   `json:"last_page"`
	PerPage     int   `json:"per_page"`
	Total       int64 `json:"total"`
}

// ListHTTPAnomalies serves GET /v1/operator/http-anomalies for platform observability.
func (h *Handler) ListHTTPAnomalies(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")

	statusGroup := strings.ToLower(strings.TrimSpace(c.DefaultQuery("status_group", "all")))
	switch statusGroup {
	case "all", "5xx", "429", "4xx", "slow":
	default:
		response.AbortWithCode(c, http.StatusBadRequest, response.ErrorCodeInvalidInput, "Invalid status_group")
		return
	}

	page, ok := parsePositiveDefault(c.Query("page"), 1, 10000)
	if !ok {
		response.AbortWithCode(c, http.StatusBadRequest, response.ErrorCodeInvalidInput, "Invalid page")
		return
	}
	perPage, ok := parsePositiveDefault(c.Query("per_page"), 20, 100)
	if !ok {
		response.AbortWithCode(c, http.StatusBadRequest, response.ErrorCodeInvalidInput, "Invalid per_page")
		return
	}
	search := strings.TrimSpace(c.Query("q"))
	if len([]rune(search)) > 160 {
		response.AbortWithCode(c, http.StatusBadRequest, response.ErrorCodeInvalidInput, "Query is too long")
		return
	}

	recorder := middleware.DefaultAnomalyRecorder
	items, total, summary := recorder.Query(middleware.AnomalyQuery{
		StatusGroup: statusGroup,
		Search:      search,
		Page:        page,
		PerPage:     perPage,
	})
	lastPage := 1
	if total > 0 {
		lastPage = int(math.Ceil(float64(total) / float64(perPage)))
	}

	response.Success(c, httpAnomaliesPageData{
		Items:   items,
		Summary: summary,
		Meta: httpAnomaliesMeta{
			CurrentPage: page,
			LastPage:    lastPage,
			PerPage:     perPage,
			Total:       total,
		},
	})
}

func parsePositiveDefault(raw string, fallback, maxVal int) (int, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return fallback, true
	}
	val, err := strconv.Atoi(raw)
	if err != nil || val < 1 || val > maxVal {
		return 0, false
	}
	return val, true
}
