package router

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/pkg/response"
)

func TestRouteConstraintFailureUsesUnifiedErrorResponse(t *testing.T) {
	gin.SetMode(gin.TestMode)

	engine := gin.New()
	r := New(engine)
	r.GET("/items/:id", func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	}).WhereNumber("id")

	req := httptest.NewRequest(http.MethodGet, "/items/not-a-number", nil)
	w := httptest.NewRecorder()

	engine.ServeHTTP(w, req)

	require.Equal(t, http.StatusNotFound, w.Code)

	var body response.ErrorResponse
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
	assert.Equal(t, http.StatusNotFound, body.Code)
	assert.Equal(t, response.ErrorCodeNotFound, body.ErrorCode)
	assert.Equal(t, "Invalid parameter: id", body.Message)
}

// TestRoutePathIsThePatternGinMatches: modules name a route to other infrastructure (the large
// body registry) by Method and Path, which must equal what gin reports for a matched request.
func TestRoutePathIsThePatternGinMatches(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	var matched string
	var route *Route
	New(engine).Group("/v1", func(v1 *Router) {
		v1.Group("", func(auth *Router) {
			route = auth.POST("/mailboxes/:mailbox_id/messages", func(c *gin.Context) {
				matched = c.Request.Method + " " + c.FullPath()
			}).Name("messages.store").WhereNumber("mailbox_id")
		})
	})
	engine.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/v1/mailboxes/7/messages", nil))
	if got := route.Method() + " " + route.Path(); got != matched || matched != "POST /v1/mailboxes/:mailbox_id/messages" {
		t.Fatalf("route = %q, gin matched %q", got, matched)
	}
}
