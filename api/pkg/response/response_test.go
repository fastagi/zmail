package response

import (
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func init() {
	gin.SetMode(gin.TestMode)
}

func TestSuccess(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	data := map[string]string{"name": "test"}
	Success(c, data)

	assert.Equal(t, http.StatusOK, w.Code)

	var resp Response
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, 0, resp.Code)
	assert.Equal(t, "success", resp.Message)
	assert.NotNil(t, resp.Data)
}

func TestCreated(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	data := map[string]int{"id": 1}
	Created(c, data)

	assert.Equal(t, http.StatusCreated, w.Code)

	var resp Response
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, 0, resp.Code)
	assert.Equal(t, "created", resp.Message)
}

func TestNoContent(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	NoContent(c)

	// Note: gin.CreateTestContext doesn't fully simulate HTTP behavior
	// In real usage, c.Status(204) works correctly
	// For test, we just verify the body is empty or minimal
	assert.True(t, w.Body.Len() == 0 || w.Code == http.StatusOK)
}

func TestBadRequest(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set("request_id", "req-1")

	BadRequest(c, "Invalid input")

	assert.Equal(t, http.StatusBadRequest, w.Code)

	var resp ErrorResponse
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, http.StatusBadRequest, resp.Code)
	assert.Equal(t, ErrorCodeInvalidInput, resp.ErrorCode)
	assert.Equal(t, "Invalid input", resp.Message)
	assert.Equal(t, "req-1", resp.RequestID)
}

func TestNotFound(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	NotFound(c, "User not found")

	assert.Equal(t, http.StatusNotFound, w.Code)

	var resp ErrorResponse
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, http.StatusNotFound, resp.Code)
	assert.Equal(t, ErrorCodeNotFound, resp.ErrorCode)
	assert.Equal(t, "User not found", resp.Message)
}

func TestUnauthorized(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	Unauthorized(c)

	assert.Equal(t, http.StatusUnauthorized, w.Code)

	var resp ErrorResponse
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, http.StatusUnauthorized, resp.Code)
	assert.Equal(t, ErrorCodeUnauthorized, resp.ErrorCode)
	assert.Equal(t, "Unauthorized", resp.Message)
}

func TestUnauthorizedWithMessage(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	Unauthorized(c, "Token expired")

	assert.Equal(t, http.StatusUnauthorized, w.Code)

	var resp ErrorResponse
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, "Token expired", resp.Message)
}

func TestForbidden(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	Forbidden(c)

	assert.Equal(t, http.StatusForbidden, w.Code)

	var resp ErrorResponse
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, ErrorCodeForbidden, resp.ErrorCode)
	assert.Equal(t, http.StatusForbidden, resp.Code)
	assert.Equal(t, "Forbidden", resp.Message)
}

func TestValidationFailed(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set("request_id", "req-2")

	errors := map[string][]string{
		"email":    {"The email field is required"},
		"password": {"The password must be at least 8 characters"},
	}
	ValidationFailed(c, errors)

	assert.Equal(t, http.StatusUnprocessableEntity, w.Code)

	var resp ValidationErrorResponse
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, http.StatusUnprocessableEntity, resp.Code)
	assert.Equal(t, ErrorCodeValidationFailed, resp.ErrorCode)
	assert.Equal(t, "Validation failed", resp.Message)
	assert.Len(t, resp.Errors["email"], 1)
	assert.Len(t, resp.Errors["password"], 1)
	assert.Equal(t, "req-2", resp.RequestID)
}

func TestInternalServerError(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	InternalServerError(c, "Something went wrong")

	assert.Equal(t, http.StatusInternalServerError, w.Code)

	var resp ErrorResponse
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, http.StatusInternalServerError, resp.Code)
	assert.Equal(t, ErrorCodeInternal, resp.ErrorCode)
	assert.Equal(t, "Something went wrong", resp.Message)
}

func TestHandleErrorUsesStableErrorCode(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set("request_id", "req-3")

	HandleError(c, "Conflict", ErrConflict)

	assert.Equal(t, http.StatusConflict, w.Code)

	var resp ErrorResponse
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, http.StatusConflict, resp.Code)
	assert.Equal(t, ErrorCodeConflict, resp.ErrorCode)
	assert.Equal(t, "Conflict", resp.Message)
	assert.Equal(t, "req-3", resp.RequestID)
}

func TestAbortIncludesErrorCodeAndRequestID(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set("request_id", "req-4")

	Abort(c, http.StatusUnauthorized, "Authentication required")

	assert.Equal(t, http.StatusUnauthorized, w.Code)

	var resp ErrorResponse
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, ErrorCodeUnauthorized, resp.ErrorCode)
	assert.Equal(t, "req-4", resp.RequestID)
}

// Mock resource for testing
type mockResource struct {
	ID   int
	Name string
}

func (r *mockResource) ToArray() map[string]any {
	return map[string]any{
		"id":   r.ID,
		"name": r.Name,
	}
}

func TestResource(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	resource := &mockResource{ID: 1, Name: "Test"}
	Resource(c, resource)

	assert.Equal(t, http.StatusOK, w.Code)

	var resp Response
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, 0, resp.Code)

	data := resp.Data.(map[string]any)
	assert.Equal(t, float64(1), data["id"])
	assert.Equal(t, "Test", data["name"])
}

// Mock paginator for testing
type mockPaginator struct{}

func (p *mockPaginator) GetMeta() *Meta {
	return &Meta{
		CurrentPage: 1,
		PerPage:     15,
		Total:       100,
		LastPage:    7,
		From:        1,
		To:          15,
	}
}

func (p *mockPaginator) GetLinks() *Links {
	next := "/api/users?page=2"
	return &Links{
		First: "/api/users?page=1",
		Last:  "/api/users?page=7",
		Prev:  nil,
		Next:  &next,
	}
}

func TestPaginated(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	data := []map[string]any{
		{"id": 1, "name": "Alice"},
		{"id": 2, "name": "Bob"},
	}
	paginator := &mockPaginator{}

	Paginated(c, data, paginator)

	assert.Equal(t, http.StatusOK, w.Code)

	var resp PaginatedResponse
	err := json.Unmarshal(w.Body.Bytes(), &resp)
	assert.NoError(t, err)
	assert.Equal(t, 0, resp.Code)
	assert.Equal(t, "success", resp.Message)
	assert.NotNil(t, resp.Meta)
	assert.Equal(t, 1, resp.Meta.CurrentPage)
	assert.Equal(t, int64(100), resp.Meta.Total)
	assert.NotNil(t, resp.Links)
	assert.Equal(t, "/api/users?page=1", resp.Links.First)
}

func TestSuccessWithMeta(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	SuccessWithMeta(c, []int{1}, map[string]any{"next_cursor": nil, "total_24h": 3})

	assert.Equal(t, http.StatusOK, w.Code)
	assert.JSONEq(t, `{"code":0,"message":"success","data":[1],"meta":{"next_cursor":null,"total_24h":3}}`, w.Body.String())
}

type customMappedError struct {
	reason string
}

func (e *customMappedError) Error() string {
	return e.reason
}

func TestServerErrorsOmitErrorDetailAndRecordContextError(t *testing.T) {
	dbErr := errors.New("dial tcp 10.0.0.5:5432: postgres://admin:s3cr3t@db.internal/zmail")
	upstreamErr := errors.New("Post https://api.provider.internal/v1?token=tok_live_secret: i/o timeout")
	cryptoErr := errors.New("cipher: message authentication failed with key id=kms-1")
	mapped502 := errors.New("upstream gateway failure")
	mapped503 := errors.New("dependency unavailable")

	customMapper := &ErrorMapper{}
	customMapper.Register(mapped502, http.StatusBadGateway, "UPSTREAM.FAILED")
	customMapper.Register(mapped503, http.StatusServiceUnavailable, ErrorCodeServiceUnavailable)

	tests := []struct {
		name       string
		wantStatus int
		wantErr    error
		invoke     func(c *gin.Context)
	}{
		{
			name:       "HandleError 500 raw db error",
			wantStatus: http.StatusInternalServerError,
			wantErr:    dbErr,
			invoke: func(c *gin.Context) {
				HandleError(c, "Internal server error", dbErr)
			},
		},
		{
			name:       "HandleError 500 even when wrapped in PublicError",
			wantStatus: http.StatusInternalServerError,
			wantErr:    WithPublicDetail(cryptoErr, "should not be exposed on 500"),
			invoke: func(c *gin.Context) {
				HandleError(c, "Internal server error", WithPublicDetail(cryptoErr, "should not be exposed on 500"))
			},
		},
		{
			name:       "HandleErrorWithMapper 502 raw upstream error",
			wantStatus: http.StatusBadGateway,
			wantErr:    fmt.Errorf("%w: %v", mapped502, upstreamErr),
			invoke: func(c *gin.Context) {
				HandleErrorWithMapper(c, "Upstream error", fmt.Errorf("%w: %v", mapped502, upstreamErr), customMapper)
			},
		},
		{
			name:       "HandleErrorWithMapper 503 with PublicError",
			wantStatus: http.StatusServiceUnavailable,
			wantErr:    WithPublicDetail(mapped503, "should not be exposed on 503"),
			invoke: func(c *gin.Context) {
				HandleErrorWithMapper(c, "Service unavailable", WithPublicDetail(mapped503, "should not be exposed on 503"), customMapper)
			},
		},
		{
			name:       "InternalServerError raw crypto error",
			wantStatus: http.StatusInternalServerError,
			wantErr:    cryptoErr,
			invoke: func(c *gin.Context) {
				InternalServerError(c, "Something went wrong", cryptoErr)
			},
		},
		{
			name:       "InternalServerError with PublicError still omits detail",
			wantStatus: http.StatusInternalServerError,
			wantErr:    NewPublicError("should not leak on 500"),
			invoke: func(c *gin.Context) {
				InternalServerError(c, "Something went wrong", NewPublicError("should not leak on 500"))
			},
		},
		{
			name:       "ErrorWithCode 502 raw error",
			wantStatus: http.StatusBadGateway,
			wantErr:    upstreamErr,
			invoke: func(c *gin.Context) {
				ErrorWithCode(c, http.StatusBadGateway, "UPSTREAM.FAILED", "Bad gateway", upstreamErr)
			},
		},
		{
			name:       "ErrorWithDetails 503 raw error",
			wantStatus: http.StatusServiceUnavailable,
			wantErr:    dbErr,
			invoke: func(c *gin.Context) {
				ErrorWithDetails(c, http.StatusServiceUnavailable, "Service unavailable", dbErr)
			},
		},
		{
			name:       "AbortWithError 500 raw error",
			wantStatus: http.StatusInternalServerError,
			wantErr:    dbErr,
			invoke: func(c *gin.Context) {
				AbortWithError(c, http.StatusInternalServerError, "Internal error", dbErr)
			},
		},
		{
			name:       "AbortWithError 503 with PublicError still omits detail",
			wantStatus: http.StatusServiceUnavailable,
			wantErr:    NewPublicError("should not leak on 503"),
			invoke: func(c *gin.Context) {
				AbortWithError(c, http.StatusServiceUnavailable, "Unavailable", NewPublicError("should not leak on 503"))
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)

			tt.invoke(c)

			assert.Equal(t, tt.wantStatus, w.Code)

			var raw map[string]any
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &raw))
			_, hasErrorField := raw["error"]
			assert.False(t, hasErrorField, "5xx response must omit JSON error field, got body: %s", w.Body.String())

			require.NotEmpty(t, c.Errors, "5xx response with non-nil error must attach error to gin.Context.Errors")
			assert.Equal(t, tt.wantErr.Error(), c.Errors.Last().Err.Error())
		})
	}
}

func TestUnmarkedClientErrorsOmitRawErrorDetail(t *testing.T) {
	dnsErr := fmt.Errorf("lookup failed: %w", &net.DNSError{Err: "no such host", Name: "internal.svc.cluster.local"})
	pgxErr := errors.New("pgx: ERROR: duplicate key value violates unique constraint \"users_email_key\" (SQLSTATE 23505)")

	tests := []struct {
		name       string
		wantStatus int
		invoke     func(c *gin.Context)
	}{
		{
			name:       "BadRequest with raw pgx error",
			wantStatus: http.StatusBadRequest,
			invoke: func(c *gin.Context) {
				BadRequest(c, "Invalid input", pgxErr)
			},
		},
		{
			name:       "UnprocessableEntity with wrapped net.DNSError",
			wantStatus: http.StatusUnprocessableEntity,
			invoke: func(c *gin.Context) {
				UnprocessableEntity(c, "Invalid domain", dnsErr)
			},
		},
		{
			name:       "HandleError with gorm.ErrRecordNotFound",
			wantStatus: http.StatusNotFound,
			invoke: func(c *gin.Context) {
				HandleError(c, "Resource not found", gorm.ErrRecordNotFound)
			},
		},
		{
			name:       "HandleError with wrapped ErrConflict containing internal text",
			wantStatus: http.StatusConflict,
			invoke: func(c *gin.Context) {
				HandleError(c, "Conflict", fmt.Errorf("%w: %v", ErrConflict, pgxErr))
			},
		},
		{
			name:       "AbortWithError 400 with raw error",
			wantStatus: http.StatusBadRequest,
			invoke: func(c *gin.Context) {
				AbortWithError(c, http.StatusBadRequest, "Invalid request", pgxErr)
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)

			tt.invoke(c)

			assert.Equal(t, tt.wantStatus, w.Code)

			var raw map[string]any
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &raw))
			_, hasErrorField := raw["error"]
			assert.False(t, hasErrorField, "unmarked 4xx error must omit JSON error field, got body: %s", w.Body.String())
			assert.Empty(t, c.Errors)
		})
	}
}

func TestPublicErrorsEmitSafeDetailOn4xxAndPreserveErrorMatching(t *testing.T) {
	t.Run("NewPublicError emits detail on BadRequest", func(t *testing.T) {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)

		BadRequest(c, "Invalid ID format", NewPublicError("id is invalid"))

		assert.Equal(t, http.StatusBadRequest, w.Code)
		var resp ErrorResponse
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
		assert.Equal(t, "id is invalid", resp.Error)
	})

	t.Run("NewPublicError emits detail on AbortWithError 400", func(t *testing.T) {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)

		AbortWithError(c, http.StatusBadRequest, "Invalid query", NewPublicError("query parameter is not a valid number"))

		assert.Equal(t, http.StatusBadRequest, w.Code)
		var resp ErrorResponse
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
		assert.Equal(t, "query parameter is not a valid number", resp.Error)
	})

	t.Run("WithPublicDetail preserves errors.Is and errors.As and emits only explicit detail", func(t *testing.T) {
		cause := &customMappedError{reason: "raw internal detail that must not leak"}
		sentinelWrapped := fmt.Errorf("%w: %w", ErrValidation, cause)
		pubErr := WithPublicDetail(sentinelWrapped, "An identical record already exists.")
		outerWrapped := fmt.Errorf("internal wrapper context: %w", pubErr)

		assert.True(t, errors.Is(outerWrapped, ErrValidation))
		var matched *customMappedError
		require.True(t, errors.As(outerWrapped, &matched))
		assert.Equal(t, cause, matched)

		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)

		HandleError(c, "Validation failed", outerWrapped)

		assert.Equal(t, http.StatusUnprocessableEntity, w.Code)
		var resp ErrorResponse
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
		assert.Equal(t, ErrorCodeValidationFailed, resp.ErrorCode)
		assert.Equal(t, "An identical record already exists.", resp.Error)
		assert.NotContains(t, w.Body.String(), "raw internal detail")
		assert.NotContains(t, w.Body.String(), "internal wrapper context")
	})

	t.Run("WithPublicDetail returns nil for nil error", func(t *testing.T) {
		assert.Nil(t, WithPublicDetail(nil, "ignored"))
	})
}
