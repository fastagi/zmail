package middleware

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func TestBodyLimitWithConfig_UsesDefaultLimitForZeroValue(t *testing.T) {
	router := gin.New()
	router.Use(BodyLimitWithConfig(BodyLimitConfig{}))
	router.POST("/upload", func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	body := strings.NewReader(strings.Repeat("a", 5*1024*1024))
	req := httptest.NewRequest(http.MethodPost, "/upload", body)
	w := httptest.NewRecorder()

	router.ServeHTTP(w, req)

	if w.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want %d; body = %s", w.Code, http.StatusNoContent, w.Body.String())
	}
}

func TestBodyLimitWithConfig_DoesNotWrapEmptyBody(t *testing.T) {
	router := gin.New()
	router.Use(BodyLimitWithConfig(BodyLimitConfig{MaxSize: 4}))
	router.GET("/empty", func(c *gin.Context) {
		if c.Request.Body != http.NoBody {
			t.Fatalf("empty request body was wrapped as %T", c.Request.Body)
		}
		c.Status(http.StatusNoContent)
	})

	req := httptest.NewRequest(http.MethodGet, "/empty", nil)
	w := httptest.NewRecorder()

	router.ServeHTTP(w, req)

	if w.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want %d", w.Code, http.StatusNoContent)
	}
}

func TestBodyLimitWithConfig_ConstrainsUnknownLengthBody(t *testing.T) {
	router := gin.New()
	router.Use(BodyLimitWithConfig(BodyLimitConfig{MaxSize: 4}))
	router.POST("/upload", func(c *gin.Context) {
		if _, err := io.ReadAll(c.Request.Body); err != nil {
			_ = c.Error(err)
			return
		}
		c.Status(http.StatusNoContent)
	})

	req := httptest.NewRequest(http.MethodPost, "/upload", strings.NewReader("12345"))
	req.ContentLength = -1
	w := httptest.NewRecorder()

	router.ServeHTTP(w, req)

	if w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status = %d, want %d; body = %s", w.Code, http.StatusRequestEntityTooLarge, w.Body.String())
	}
}

func TestBodyLimitWithConfig_UsesErrorContract(t *testing.T) {
	router := gin.New()
	router.Use(RequestIDWithConfig(RequestIDConfig{
		Generator: func() string { return "req_body_limit" },
	}))
	router.Use(BodyLimitWithConfig(BodyLimitConfig{
		MaxSize: 4,
	}))
	router.POST("/upload", func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	req := httptest.NewRequest(http.MethodPost, "/upload", strings.NewReader("12345"))
	w := httptest.NewRecorder()

	router.ServeHTTP(w, req)

	if w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status = %d, want %d; body = %s", w.Code, http.StatusRequestEntityTooLarge, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), `"error_code":"COMMON.REQUEST_TOO_LARGE"`) {
		t.Fatalf("body = %s, want COMMON.REQUEST_TOO_LARGE", w.Body.String())
	}
	if !strings.Contains(w.Body.String(), `"request_id":"req_body_limit"`) {
		t.Fatalf("body = %s, want request_id", w.Body.String())
	}
}

// raisedRouter has a global limit of 4 bytes, one route registered to read 16 bytes, and ordinary
// routes that read or ignore their body. The large route's handler is a single function, as the
// API's router registers every route: nothing of the limit may depend on route middleware.
func raisedRouter() *gin.Engine {
	router := gin.New()
	large := NewLargeBodyRoutes()
	large.Allow(http.MethodPost, "/v1/large/:id", 16, nil)
	router.Use(BodyLimitWithConfig(BodyLimitConfig{MaxSize: 4, LargeRoutes: large}))
	read := func(c *gin.Context) {
		body, err := io.ReadAll(c.Request.Body)
		if err != nil {
			_ = c.Error(err)
			return
		}
		c.String(http.StatusOK, "%d", len(body))
	}
	router.Group("/v1").POST("/large/:id", read)
	// Same path, another method: the registration names one route only.
	router.Group("/v1").PUT("/large/:id", read)
	router.POST("/ordinary", func(c *gin.Context) { c.Status(http.StatusNoContent) })
	router.POST("/ordinary-read", read)
	return router
}

func postBody(router *gin.Engine, path string, body io.Reader) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, path, body))
	return recorder
}

func putBody(router *gin.Engine, path string, body io.Reader) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodPut, path, body))
	return recorder
}

func TestLargeBodyRoutes_NeverRaisePastTheCeiling(t *testing.T) {
	large := NewLargeBodyRoutes()
	large.Allow(http.MethodPost, "/mail", MaxRaisedBodyLimit+1, nil)
	router := gin.New()
	router.Use(BodyLimitWithConfig(BodyLimitConfig{MaxSize: 4, LargeRoutes: large}))
	router.POST("/mail", func(c *gin.Context) { c.Status(http.StatusNoContent) })
	request := httptest.NewRequest(http.MethodPost, "/mail", http.NoBody)
	request.Body = io.NopCloser(strings.NewReader("x"))
	request.ContentLength = MaxRaisedBodyLimit + 1
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("declared length over the ceiling = %d; want 413", recorder.Code)
	}
}

func TestLargeBodyRoutes_LetOnlyTheirRouteReadPastTheGlobalLimit(t *testing.T) {
	router := raisedRouter()
	if w := postBody(router, "/v1/large/7", strings.NewReader(strings.Repeat("x", 16))); w.Code != http.StatusOK || w.Body.String() != "16" {
		t.Fatalf("raised route at its limit = %d %q; want 200 16", w.Code, w.Body.String())
	}
	for name, w := range map[string]*httptest.ResponseRecorder{
		"raised route over its limit":           postBody(router, "/v1/large/7", strings.NewReader(strings.Repeat("x", 17))),
		"same path with another method":         putBody(router, "/v1/large/7", strings.NewReader(strings.Repeat("x", 16))),
		"ordinary route that ignores its body":  postBody(router, "/ordinary", strings.NewReader("12345")),
		"ordinary route within the raised size": postBody(router, "/ordinary-read", strings.NewReader(strings.Repeat("x", 16))),
	} {
		if w.Code != http.StatusRequestEntityTooLarge || !strings.Contains(w.Body.String(), `"error_code":"COMMON.REQUEST_TOO_LARGE"`) {
			t.Errorf("%s = %d %s; want 413 COMMON.REQUEST_TOO_LARGE", name, w.Code, w.Body.String())
		}
	}
}

func TestLargeBodyRoutes_ConstrainUnknownLengthBody(t *testing.T) {
	router := raisedRouter()
	// A reader that is not a known type leaves Content-Length unset, as chunked upload does.
	unknown := func(size int) io.Reader { return io.MultiReader(strings.NewReader(strings.Repeat("x", size))) }
	if w := postBody(router, "/v1/large/7", unknown(16)); w.Code != http.StatusOK || w.Body.String() != "16" {
		t.Fatalf("chunked body at the limit = %d %q; want 200 16", w.Code, w.Body.String())
	}
	if w := postBody(router, "/v1/large/7", unknown(17)); w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("chunked body over the limit = %d; want 413", w.Code)
	}
	if w := postBody(router, "/ordinary-read", unknown(5)); w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("chunked body over the global limit = %d; want 413", w.Code)
	}
}

func TestBodyBudget_TurnsAwayWhatDoesNotFitInTime(t *testing.T) {
	const megabyte = 1 << 20
	budget := NewBodyBudget(3*megabyte, 20*time.Millisecond)
	var exhausted atomic.Int64
	budget.OnExhausted = func(_ *gin.Context, weight int64) { exhausted.Add(weight) }
	entered, release := make(chan struct{}, 2), make(chan struct{})
	router := gin.New()
	routes := NewLargeBodyRoutes()
	routes.Allow(http.MethodPost, "/mail", 8*megabyte, budget)
	router.Use(BodyLimitWithConfig(BodyLimitConfig{MaxSize: megabyte, LargeRoutes: routes}))
	// The budget is held until the handler has returned, not just while middleware runs.
	router.POST("/mail", func(c *gin.Context) {
		_, _ = io.Copy(io.Discard, c.Request.Body)
		entered <- struct{}{}
		<-release
		c.Status(http.StatusNoContent)
	})

	large := func() *httptest.ResponseRecorder {
		return postBody(router, "/mail", strings.NewReader(strings.Repeat("x", 2*megabyte)))
	}
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { done <- large() }()
	<-entered

	// 2 MiB of 3 are taken: another 2 MiB request waits and is turned away; a small one never waits.
	refused := large()
	if refused.Code != http.StatusServiceUnavailable || refused.Header().Get("Retry-After") != "5" ||
		!strings.Contains(refused.Body.String(), `"error_code":"COMMON.SERVICE_UNAVAILABLE"`) {
		t.Fatalf("second large request = %d %v %s; want 503 with Retry-After", refused.Code, refused.Header(), refused.Body.String())
	}
	if exhausted.Load() != 2*megabyte {
		t.Fatalf("exhausted weight = %d; want %d", exhausted.Load(), 2*megabyte)
	}
	// A small request on the same route never waits.
	smallDone := make(chan *httptest.ResponseRecorder, 1)
	go func() { smallDone <- postBody(router, "/mail", strings.NewReader("tiny")) }()
	<-entered
	close(release)
	if small := <-smallDone; small.Code != http.StatusNoContent {
		t.Fatalf("small request = %d; want 204", small.Code)
	}
	if first := <-done; first.Code != http.StatusNoContent {
		t.Fatalf("first large request = %d; want 204", first.Code)
	}
	// The share came back: the next large request runs.
	go func() { done <- large() }()
	<-entered
	if again := <-done; again.Code != http.StatusNoContent {
		t.Fatalf("large request after release = %d; want 204", again.Code)
	}
}

func TestBodyBudget_RunsOneRequestLargerThanTheWholeBudgetAlone(t *testing.T) {
	budget := NewBodyBudget(1<<20, 20*time.Millisecond)
	router := gin.New()
	routes := NewLargeBodyRoutes()
	routes.Allow(http.MethodPost, "/mail", 8<<20, budget)
	router.Use(BodyLimitWithConfig(BodyLimitConfig{MaxSize: 1 << 20, LargeRoutes: routes}))
	router.POST("/mail", func(c *gin.Context) { c.Status(http.StatusNoContent) })
	if w := postBody(router, "/mail", strings.NewReader(strings.Repeat("x", 2<<20))); w.Code != http.StatusNoContent {
		t.Fatalf("request larger than the budget = %d; want 204", w.Code)
	}
}

// TestLargeBodyRoutes_DeferredRouteTakesNothingUntilAdmitted: a deferred route's body cannot be
// read, and costs no budget, before its handler admits it; what it took comes back afterwards.
func TestLargeBodyRoutes_DeferredRouteTakesNothingUntilAdmitted(t *testing.T) {
	const megabyte = 1 << 20
	budget := NewBodyBudget(2*megabyte, 20*time.Millisecond)
	routes := NewLargeBodyRoutes()
	routes.AllowDeferred(http.MethodPost, "/inbound", 8*megabyte, budget)
	router := gin.New()
	router.Use(BodyLimitWithConfig(BodyLimitConfig{MaxSize: megabyte, LargeRoutes: routes}))
	router.POST("/inbound", func(c *gin.Context) {
		if c.GetHeader("X-Admit") == "" {
			// Refused by its headers: reading now must fail, and nothing was charged.
			if _, err := c.Request.Body.Read(make([]byte, 1)); !errors.Is(err, ErrLargeBodyNotAdmitted) {
				t.Errorf("read before admission = %v; want ErrLargeBodyNotAdmitted", err)
			}
			c.Status(http.StatusUnauthorized)
			return
		}
		if !AdmitLargeBody(c) {
			return
		}
		body, err := io.ReadAll(c.Request.Body)
		if err != nil {
			_ = c.Error(err)
			return
		}
		// A second, nested request finds the budget taken while this one holds it.
		if c.GetHeader("X-Admit") == "outer" {
			inner := httptest.NewRequest(http.MethodPost, "/inbound", strings.NewReader(strings.Repeat("x", 2*megabyte)))
			inner.Header.Set("X-Admit", "inner")
			recorder := httptest.NewRecorder()
			router.ServeHTTP(recorder, inner)
			c.Header("X-Inner-Status", strconv.Itoa(recorder.Code))
		}
		c.String(http.StatusOK, "%d", len(body))
	})
	post := func(admit string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPost, "/inbound", strings.NewReader(strings.Repeat("x", 2*megabyte)))
		if admit != "" {
			request.Header.Set("X-Admit", admit)
		}
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, request)
		return recorder
	}
	for range 3 {
		if w := post(""); w.Code != http.StatusUnauthorized {
			t.Fatalf("refused request = %d; want 401", w.Code)
		}
	}
	outer := post("outer")
	if outer.Code != http.StatusOK || outer.Header().Get("X-Inner-Status") != "503" {
		t.Fatalf("admitted request = %d, nested = %s; want 200 and 503", outer.Code, outer.Header().Get("X-Inner-Status"))
	}
	if w := post("again"); w.Code != http.StatusOK {
		t.Fatalf("request after release = %d; want 200", w.Code)
	}
}

func TestAdmitLargeBody_IsANoOpOnOrdinaryRoutes(t *testing.T) {
	router := gin.New()
	router.POST("/plain", func(c *gin.Context) {
		if !AdmitLargeBody(c) {
			t.Error("AdmitLargeBody refused a request on a route that is not deferred")
		}
		c.Status(http.StatusNoContent)
	})
	if w := postBody(router, "/plain", strings.NewReader("x")); w.Code != http.StatusNoContent {
		t.Fatalf("plain route = %d; want 204", w.Code)
	}
}
