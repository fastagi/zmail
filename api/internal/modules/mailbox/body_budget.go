package mailbox

import (
	"bytes"
	"io"
	"log/slog"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/middleware"
)

const (
	// maxSendBodyBytes bounds a send request: domain.MaxMailAttachmentBytes of files as base64
	// (33.4 MiB), two bodies of domain.MaxMailBodyBytes, and room for JSON escaping.
	maxSendBodyBytes = 36 << 20
	// maxInboundBodyBytes lets the handler itself refuse an inbound body above MaxInboundBytes with
	// the inbound error code; it reads one byte past the limit and no more.
	maxInboundBodyBytes = middleware.MaxRaisedBodyLimit
)

// largeBodyBudgeter is implemented by the service that knows the configured send budget.
type largeBodyBudgeter interface {
	LargeBodyBudgetBytes() int64
}

// inboundBodyBudgeter is implemented by the service that knows the configured inbound budget.
type inboundBodyBudgeter interface {
	InboundBodyBudgetBytes() int64
}

// newLargeBodyBudget builds the byte budget shared by the send routes.
func newLargeBodyBudget(service any) *middleware.BodyBudget {
	capacity := int64(config.DefaultMailboxLargeBodyBudgetMB) << 20
	if budgeter, ok := service.(largeBodyBudgeter); ok && budgeter.LargeBodyBudgetBytes() > 0 {
		capacity = budgeter.LargeBodyBudgetBytes()
	}
	return newBodyBudget(capacity, "mailbox.large_body_budget_exhausted")
}

// newInboundBodyBudget builds the byte budget shared by the inbound delivery routes.
func newInboundBodyBudget(service any) *middleware.BodyBudget {
	capacity := int64(config.DefaultMailboxInboundBodyBudgetMB) << 20
	if budgeter, ok := service.(inboundBodyBudgeter); ok && budgeter.InboundBodyBudgetBytes() > 0 {
		capacity = budgeter.InboundBodyBudgetBytes()
	}
	return newBodyBudget(capacity, "mailbox.inbound_body_budget_exhausted")
}

func newBodyBudget(capacity int64, exhaustedEvent string) *middleware.BodyBudget {
	budget := middleware.NewBodyBudget(capacity, 0)
	budget.OnExhausted = func(c *gin.Context, weight int64) {
		slog.WarnContext(c.Request.Context(), exhaustedEvent, "route", c.FullPath(), "declared_bytes", weight)
	}
	return budget
}

// LargeBodyBudgetBytes is the configured budget for large send request bodies.
func (s *service) LargeBodyBudgetBytes() int64 {
	return s.settings.LargeBodyBudgetBytes
}

// InboundBodyBudgetBytes is the configured budget for inbound deliveries, apart from sends.
func (s *service) InboundBodyBudgetBytes() int64 {
	return s.settings.InboundBodyBudgetBytes
}

// readInboundBody reads a body of at most limit bytes, and one byte more when it is longer so the
// caller can tell. A declared length sizes the buffer once instead of growing it by doubling.
func readInboundBody(body io.Reader, declared int64, limit int) ([]byte, error) {
	reader := io.LimitReader(body, int64(limit)+1)
	if declared <= 0 || declared > int64(limit) {
		return io.ReadAll(reader)
	}
	buffer := bytes.NewBuffer(make([]byte, 0, declared+1))
	_, err := buffer.ReadFrom(reader)
	return buffer.Bytes(), err
}
