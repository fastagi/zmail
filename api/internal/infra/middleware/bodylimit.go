package middleware

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/sync/semaphore"

	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/pkg/response"
)

// BodyLimitConfig holds body limit middleware configuration
type BodyLimitConfig struct {
	// MaxSize is the maximum allowed request body size in bytes
	// Default: 10MB
	MaxSize int64

	// ErrorMessage is the message returned when limit is exceeded
	// Default: "Request body too large"
	ErrorMessage string

	// LargeRoutes names the routes that may read more than MaxSize. Every other route keeps
	// MaxSize; nil means no route may.
	LargeRoutes *LargeBodyRoutes
}

// MaxRaisedBodyLimit is the most a route may raise its body limit to.
const MaxRaisedBodyLimit int64 = 64 << 20

// LargeBodyRoutes names the routes that may read a body larger than the global limit, and the
// budget each is charged to. The global body limit middleware applies it, because it is the one
// place that runs around the whole request: route middleware runs inside the route's handler and
// cannot release anything after it.
type LargeBodyRoutes struct {
	mu     sync.RWMutex
	routes map[string]largeBodyRoute
}

type largeBodyRoute struct {
	maxBytes int64
	budget   *BodyBudget
	// deferred routes take their share of the budget when the handler calls AdmitLargeBody,
	// not before the handler runs.
	deferred bool
}

// largeBodyAdmissionKey holds the pending admission of a deferred route.
const largeBodyAdmissionKey = "middleware.large_body.admission"

// ErrLargeBodyNotAdmitted is what reading the body of a deferred route returns before the handler
// called AdmitLargeBody.
var ErrLargeBodyNotAdmitted = errors.New("large request body read before it was admitted")

// largeBodyAdmission is the state of one request on a deferred route.
type largeBodyAdmission struct {
	budget   *BodyBudget
	maxBytes int64
	admitted bool
	release  func()
}

// gatedBody refuses to be read until its request was admitted, so a handler that forgets
// AdmitLargeBody fails instead of reading an unbudgeted body.
type gatedBody struct {
	io.ReadCloser
	admission *largeBodyAdmission
}

func (b *gatedBody) Read(p []byte) (int, error) {
	if !b.admission.admitted {
		return 0, ErrLargeBodyNotAdmitted
	}
	return b.ReadCloser.Read(p)
}

// AdmitLargeBody charges the request to its route's budget; a handler on a route registered with
// AllowDeferred calls it after the checks that need no body and before it reads the body. It
// reports false after answering 503 COMMON.SERVICE_UNAVAILABLE when the budget has no room in
// time. On any other route it does nothing and reports true.
func AdmitLargeBody(c *gin.Context) bool {
	value, ok := c.Get(largeBodyAdmissionKey)
	if !ok {
		return true
	}
	admission, ok := value.(*largeBodyAdmission)
	if !ok || admission.admitted {
		return true
	}
	release, admitted := admission.budget.acquire(c, admission.maxBytes)
	if !admitted {
		return false
	}
	admission.admitted, admission.release = true, release
	return true
}

// DefaultLargeBodyRoutes is the registry the API's global body limit reads. Modules add their
// routes to it while they register them.
var DefaultLargeBodyRoutes = NewLargeBodyRoutes()

// NewLargeBodyRoutes creates an empty registry.
func NewLargeBodyRoutes() *LargeBodyRoutes {
	return &LargeBodyRoutes{routes: make(map[string]largeBodyRoute)}
}

// Allow lets the route with this method and full path pattern (as gin reports it, for example
// "/v1/mailboxes/:mailbox_id/messages") read up to maxBytes, never more than MaxRaisedBodyLimit.
// A budget, when given, bounds the bytes all such requests hold at once; a request takes its
// share before the route's handler runs.
func (r *LargeBodyRoutes) Allow(method, fullPath string, maxBytes int64, budget *BodyBudget) {
	r.allow(method, fullPath, largeBodyRoute{maxBytes: maxBytes, budget: budget})
}

// AllowDeferred is Allow for a route whose handler decides when the body may be read: nothing
// is charged to the budget, and the body cannot be read, until the handler calls AdmitLargeBody.
// Use it for a route without authentication in front, so a request that fails the checks which
// need no body never takes a share.
func (r *LargeBodyRoutes) AllowDeferred(method, fullPath string, maxBytes int64, budget *BodyBudget) {
	r.allow(method, fullPath, largeBodyRoute{maxBytes: maxBytes, budget: budget, deferred: true})
}

func (r *LargeBodyRoutes) allow(method, fullPath string, route largeBodyRoute) {
	maxBytes := route.maxBytes
	if maxBytes > MaxRaisedBodyLimit {
		maxBytes = MaxRaisedBodyLimit
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	route.maxBytes = maxBytes
	r.routes[method+" "+fullPath] = route
}

func (r *LargeBodyRoutes) lookup(c *gin.Context) (largeBodyRoute, bool) {
	if r == nil {
		return largeBodyRoute{}, false
	}
	fullPath := c.FullPath()
	if fullPath == "" {
		return largeBodyRoute{}, false
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	route, ok := r.routes[c.Request.Method+" "+fullPath]
	return route, ok
}

const bodyTooLargeMessage = "Request body too large"

// DefaultBodyLimitConfig returns default body limit configuration
func DefaultBodyLimitConfig() BodyLimitConfig {
	return BodyLimitConfig{
		MaxSize:      10 * 1024 * 1024, // 10MB
		ErrorMessage: "Request body too large",
	}
}

// BodyLimitFromConfig returns body limit middleware using global config
// Uses MIDDLEWARE_BODY_LIMIT_MB env var (in megabytes)
func BodyLimitFromConfig() gin.HandlerFunc {
	maxSize := int64(10 * 1024 * 1024) // default 10MB
	if config.GlobalConfig != nil && config.GlobalConfig.Middleware.BodyLimit > 0 {
		maxSize = config.GlobalConfig.Middleware.BodyLimit
	}
	return BodyLimit(maxSize)
}

// BodyLimit returns body limit middleware with size in bytes
func BodyLimit(maxSize int64) gin.HandlerFunc {
	return BodyLimitWithConfig(BodyLimitConfig{
		MaxSize:      maxSize,
		ErrorMessage: "Request body too large",
	})
}

// BodyLimitWithConfig returns body limit middleware with custom config
func BodyLimitWithConfig(cfg BodyLimitConfig) gin.HandlerFunc {
	defaults := DefaultBodyLimitConfig()
	if cfg.MaxSize <= 0 {
		cfg.MaxSize = defaults.MaxSize
	}
	if cfg.ErrorMessage == "" {
		cfg.ErrorMessage = defaults.ErrorMessage
	}

	return func(c *gin.Context) {
		limit := cfg.MaxSize
		var budget *BodyBudget
		deferred := false
		if route, ok := cfg.LargeRoutes.lookup(c); ok && route.maxBytes > limit {
			limit, budget, deferred = route.maxBytes, route.budget, route.deferred
		}

		// Check Content-Length header first (fast path)
		if c.Request.ContentLength > limit {
			response.AbortWithCode(c, http.StatusRequestEntityTooLarge, response.ErrorCodeRequestTooLarge, cfg.ErrorMessage)
			return
		}

		// net/http uses http.NoBody for requests without a payload. Avoid
		// allocating a reader wrapper when there is nothing to constrain.
		if c.Request.Body == nil || c.Request.Body == http.NoBody {
			c.Next()
			return
		}

		// A large body is charged to its budget before any of it is read, and given back when
		// the whole request is done.
		if deferred {
			// The handler admits the body itself, after its own checks; whatever it took is
			// given back here.
			admission := &largeBodyAdmission{budget: budget, maxBytes: limit}
			c.Set(largeBodyAdmissionKey, admission)
			c.Request.Body = &gatedBody{ReadCloser: c.Request.Body, admission: admission}
			defer func() {
				if admission.release != nil {
					admission.release()
				}
			}()
		} else {
			release, admitted := budget.acquire(c, limit)
			if !admitted {
				return
			}
			defer release()
		}

		// Wrap the body with a size limiter
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)

		c.Next()

		// Check if we hit the limit during body read
		var maxBytesErr *http.MaxBytesError
		if last := c.Errors.Last(); last != nil && errors.As(last.Err, &maxBytesErr) && !c.Writer.Written() {
			response.AbortWithCode(c, http.StatusRequestEntityTooLarge, response.ErrorCodeRequestTooLarge, cfg.ErrorMessage)
		}
	}
}

const (
	// bodyBudgetThreshold is the declared size below which a request does not count against a
	// BodyBudget: ordinary requests never wait.
	bodyBudgetThreshold int64 = 1 << 20
	// DefaultBodyBudgetWait is how long a large request waits for its share of a BodyBudget.
	DefaultBodyBudgetWait = 10 * time.Second
	// bodyBudgetRetryAfterSeconds is the Retry-After of a request the budget turned away.
	bodyBudgetRetryAfterSeconds = 5
)

// BodyBudget bounds the bytes of large request bodies one process handles at once, so memory
// stays bounded however many large requests arrive together. A request on a route of
// LargeBodyRoutes takes its declared length before its body is read and gives it back when the
// request is done.
type BodyBudget struct {
	capacity int64
	wait     time.Duration
	slots    *semaphore.Weighted
	// OnExhausted, when set, is told of every request turned away.
	OnExhausted func(c *gin.Context, weight int64)
}

// NewBodyBudget creates a budget of capacity bytes. A request waits at most wait for its share;
// zero uses DefaultBodyBudgetWait.
func NewBodyBudget(capacity int64, wait time.Duration) *BodyBudget {
	if capacity < 1 {
		capacity = 1
	}
	if wait <= 0 {
		wait = DefaultBodyBudgetWait
	}
	return &BodyBudget{capacity: capacity, wait: wait, slots: semaphore.NewWeighted(capacity)}
}

// acquire charges a request to the budget. maxBody is the route's body limit: a request without
// a declared length is charged all of it. A request that cannot get its share in time is answered
// 503 COMMON.SERVICE_UNAVAILABLE with Retry-After, and admitted is false. The caller runs release
// when the request is done.
func (b *BodyBudget) acquire(c *gin.Context, maxBody int64) (release func(), admitted bool) {
	weight := c.Request.ContentLength
	if weight < 0 || weight > maxBody {
		weight = maxBody
	}
	if b == nil || weight <= bodyBudgetThreshold {
		return func() {}, true
	}
	// One request larger than the whole budget still runs, alone.
	if weight > b.capacity {
		weight = b.capacity
	}
	waitCtx, cancel := context.WithTimeout(c.Request.Context(), b.wait)
	err := b.slots.Acquire(waitCtx, weight)
	cancel()
	if err != nil {
		if b.OnExhausted != nil {
			b.OnExhausted(c, weight)
		}
		c.Header("Retry-After", strconv.Itoa(bodyBudgetRetryAfterSeconds))
		response.AbortWithCode(c, http.StatusServiceUnavailable, response.ErrorCodeServiceUnavailable, "The server is handling too many large requests")
		return nil, false
	}
	return func() { b.slots.Release(weight) }, true
}
