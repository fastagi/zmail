package mailbox

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	"github.com/fastagi/zmail/api/internal/infra/middleware"
)

// TestBuildAttachmentsAcceptsTwentyFiveMiBAndNoMore: the limit is the decoded total, whether a
// file arrives as base64 or as bytes a mail app submitted.
func TestBuildAttachmentsAcceptsTwentyFiveMiBAndNoMore(t *testing.T) {
	if domain.MaxMailAttachmentBytes != 25<<20 {
		t.Fatalf("attachment limit = %d; want 25 MiB", domain.MaxMailAttachmentBytes)
	}
	whole := bytes.Repeat([]byte{'x'}, domain.MaxMailAttachmentBytes)
	built, err := buildAttachments([]AttachmentInput{{Filename: "a.bin", Content: base64.StdEncoding.EncodeToString(whole)}})
	if err != nil || len(built) != 1 || built[0].Size != domain.MaxMailAttachmentBytes {
		t.Fatalf("25 MiB as base64 = %v", err)
	}
	if built, err = buildAttachments([]AttachmentInput{{Filename: "a.bin", Decoded: whole}}); err != nil || built[0].Size != len(whole) {
		t.Fatalf("25 MiB as bytes = %v", err)
	}
	over := append(whole, 'x')
	for name, inputs := range map[string][]AttachmentInput{
		"one byte over as base64": {{Filename: "a.bin", Content: base64.StdEncoding.EncodeToString(over)}},
		"one byte over as bytes":  {{Filename: "a.bin", Decoded: over}},
		"one byte over in total":  {{Filename: "a.bin", Decoded: whole}, {Filename: "b.bin", Content: b64("x")}},
	} {
		if _, err = buildAttachments(inputs); !errors.Is(err, ErrMailMessageInvalid) {
			t.Errorf("%s: error = %v; want an invalid message", name, err)
		}
	}
}

// TestInboundMailKeepsAFileLargerThanTheSendLimit: inbound mail is bounded by its raw size, so a
// delivered file is never cut; a submission of the same message is refused.
func TestInboundMailKeepsAFileLargerThanTheSendLimit(t *testing.T) {
	raw := relatedSubmission(1, domain.MaxMailAttachmentBytes+1024)
	if len(raw) > MaxInboundBytes {
		t.Fatalf("fixture is %d bytes, larger than inbound mail may be", len(raw))
	}
	parsed, err := parseMail(raw)
	if err != nil || len(parsed.Attachments) != 1 || parsed.Attachments[0].Size != domain.MaxMailAttachmentBytes+1024 {
		t.Fatalf("inbound attachments = %+v, %v; want the whole file", len(parsed.Attachments), err)
	}
	var refused *domain.MailClientSubmitError
	if _, err = parseSubmission(raw); !errors.As(err, &refused) || refused.Kind != domain.MailClientSubmitTooLarge {
		t.Fatalf("submission = %v; want too large", err)
	}
}

// TestSendTooLargeForTheProviderIsStoredFailedAndSaysSo: a message no provider can carry is kept
// as failed with its own failure code, answers ErrMailMessageTooLarge, and a retry with the same
// idempotency key answers the same without sending again.
func TestSendTooLargeForTheProviderIsStoredFailedAndSaysSo(t *testing.T) {
	fixture := newServiceFixture(t)
	mailbox := fixture.mailbox(t, 1, "hello")
	fixture.transport.err = &mailtransport.Error{Code: mailtransport.FailureMessageTooLarge, Permanent: true, TooLarge: true}
	input := SendInput{
		To: []string{"x@example.com"}, Subject: "s", Text: "b", IdempotencyKey: "large-1",
		Attachments: []AttachmentInput{{Filename: "a.bin", Content: b64("payload")}},
	}

	message, _, err := fixture.service.SendMessage(context.Background(), as(1), mailbox.ID, input)
	if !errors.Is(err, ErrMailMessageTooLarge) || errors.Is(err, ErrMailDeliveryFailed) {
		t.Fatalf("error = %v; want ErrMailMessageTooLarge", err)
	}
	if message == nil || message.Status != domain.MailStatusFailed || message.FailureCode != mailtransport.FailureMessageTooLarge {
		t.Fatalf("message = %+v; want failed with %s", message, mailtransport.FailureMessageTooLarge)
	}
	if !isRecordedSendFailure(err) {
		t.Fatal("a too-large send is a failure already recorded on the message")
	}
	if _, _, err = fixture.service.SendMessage(context.Background(), as(1), mailbox.ID, input); !errors.Is(err, ErrMailMessageTooLarge) {
		t.Fatalf("replay error = %v; want ErrMailMessageTooLarge", err)
	}
	if len(fixture.transport.sent) != 1 {
		t.Fatalf("provider calls = %d; a replay must not send again", len(fixture.transport.sent))
	}
	var refused *domain.MailClientSubmitError
	if submitErr := classifySubmitError(err); !errors.As(submitErr, &refused) || refused.Kind != domain.MailClientSubmitTooLarge {
		t.Fatalf("mail app answer = %v; want too large", submitErr)
	}
}

// largeMailRouter serves the send and inbound routes behind the global 10 MiB body limit, as the
// API does.
func largeMailRouter(t *testing.T) (*handlerFixture, *gin.Engine) {
	t.Helper()
	fixture, router, _ := largeMailRouterWithHandler(t)
	return fixture, router
}

const largeMailInboundSecret = "ssssssssssssssssssssssssssssssss"

func largeMailRouterWithHandler(t *testing.T) (*handlerFixture, *gin.Engine, *Handler) {
	t.Helper()
	fixture := newHandlerFixtureWith(t, membership(domain.OrganizationRoleOwner), Settings{
		Domain: "mail.example", DailySendLimit: 100, InboundSecret: largeMailInboundSecret, InboundTolerance: 5 * time.Minute,
	})
	handler := NewHandler(fixture.service)
	router := gin.New()
	large := middleware.NewLargeBodyRoutes()
	large.Allow(http.MethodPost, "/mailboxes/:mailbox_id/messages", maxSendBodyBytes, handler.largeBodyBudget())
	large.AllowDeferred(http.MethodPost, "/inbound-mail-messages", maxInboundBodyBytes, handler.inboundBodyBudget())
	router.Use(middleware.BodyLimitWithConfig(middleware.BodyLimitConfig{MaxSize: 10 << 20, LargeRoutes: large}))
	router.Use(func(c *gin.Context) {
		c.Request = c.Request.WithContext(domain.WithOrganizationContext(c.Request.Context(), *membership(domain.OrganizationRoleOwner)))
		c.Next()
	})
	router.POST("/mailboxes/:mailbox_id/messages", handler.SendMessage)
	router.POST("/inbound-mail-messages", handler.ReceiveInbound)
	return fixture, router, handler
}

func TestSendRouteAcceptsTwentyMiBOfFilesBehindTheGlobalBodyLimit(t *testing.T) {
	fixture, router := largeMailRouter(t)
	post := func(path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, request)
		return recorder
	}
	if _, err := fixture.service.CreateMailbox(t.Context(), as(7), sharedWithHandlerUser("hello")); err != nil {
		t.Fatalf("CreateMailbox: %v", err)
	}
	send := func(fileBytes int) *httptest.ResponseRecorder {
		content := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{'z'}, fileBytes))
		return post("/mailboxes/1/messages", fmt.Sprintf(
			`{"to":["bob@example.com"],"subject":"Files","text":"Body","attachments":[{"filename":"big.bin","content":%q}]}`, content))
	}
	sent := send(20 << 20)
	if sent.Code != http.StatusCreated {
		t.Fatalf("20 MiB send = %d %s", sent.Code, sent.Body.String()[:min(300, sent.Body.Len())])
	}
	var stored int
	for _, attachments := range fixture.repo.attachments {
		for _, attachment := range attachments {
			stored += attachment.Size
		}
	}
	if stored != 20<<20 {
		t.Fatalf("stored attachment bytes = %d; want 20 MiB", stored)
	}
	if over := send(domain.MaxMailAttachmentBytes + 1); over.Code != http.StatusUnprocessableEntity || !strings.Contains(over.Body.String(), domain.CodeMailMessageInvalid) {
		t.Fatalf("25 MiB + 1 = %d %s; want 422 %s", over.Code, over.Body.String(), domain.CodeMailMessageInvalid)
	}
	if huge := send(28 << 20); huge.Code != http.StatusRequestEntityTooLarge || !strings.Contains(huge.Body.String(), "COMMON.REQUEST_TOO_LARGE") {
		t.Fatalf("a body over 36 MiB = %d %s; want 413 COMMON.REQUEST_TOO_LARGE", huge.Code, huge.Body.String())
	}
}

func TestInboundRouteRefusesMoreThanFortyMiBWithItsOwnCode(t *testing.T) {
	_, router := largeMailRouter(t)
	deliver := func(size int) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPost, "/inbound-mail-messages", bytes.NewReader(make([]byte, size)))
		signInboundRequest(request, "hello@mail.example", nil)
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, request)
		return recorder
	}
	if over := deliver(MaxInboundBytes + 1); over.Code != http.StatusRequestEntityTooLarge || !strings.Contains(over.Body.String(), domain.CodeMailInboundTooLarge) {
		t.Fatalf("40 MiB + 1 = %d %s; want 413 %s", over.Code, over.Body.String(), domain.CodeMailInboundTooLarge)
	}
	// At the limit the body is read whole; it then fails on its signature, not its size.
	if at := deliver(MaxInboundBytes); at.Code == http.StatusRequestEntityTooLarge {
		t.Fatalf("40 MiB = %d %s; the size itself must be accepted", at.Code, at.Body.String())
	}
}

// signInboundRequest gives a delivery the headers of the mail edge. With raw nil the signature is
// well formed and fresh but does not match the body, which is all the checks before the body
// can tell.
func signInboundRequest(request *http.Request, recipient string, raw []byte) {
	now := time.Now().Unix()
	request.Header.Set(InboundRecipientHeader, recipient)
	request.Header.Set(InboundSignatureHeader, fmt.Sprintf("t=%d,v1=%s", now, signInbound(largeMailInboundSecret, now, recipient, raw)))
}

// unreadableBody fails the test when anything reads it.
type unreadableBody struct{ t *testing.T }

func (b unreadableBody) Read([]byte) (int, error) {
	b.t.Error("the body was read before the delivery passed its header checks")
	return 0, io.EOF
}
func (unreadableBody) Close() error { return nil }

// TestInboundIsRefusedByItsHeadersBeforeTheBodyIsRead: the inbound routes take no session, so
// a delivery that cannot be genuine by its headers alone costs neither a read nor inbound budget.
func TestInboundIsRefusedByItsHeadersBeforeTheBodyIsRead(t *testing.T) {
	_, router, handler := largeMailRouterWithHandler(t)
	_ = handler
	stale := time.Now().Add(-time.Hour).Unix()
	for name, headers := range map[string]map[string]string{
		"no signature header": {InboundRecipientHeader: "hello@mail.example"},
		"malformed signature": {InboundRecipientHeader: "hello@mail.example", InboundSignatureHeader: "v1=zz"},
		"short signature":     {InboundRecipientHeader: "hello@mail.example", InboundSignatureHeader: fmt.Sprintf("t=%d,v1=abcd", time.Now().Unix())},
		"stale timestamp": {InboundRecipientHeader: "hello@mail.example",
			InboundSignatureHeader: fmt.Sprintf("t=%d,v1=%s", stale, signInbound(largeMailInboundSecret, stale, "hello@mail.example", nil))},
		"no recipient header": {InboundSignatureHeader: fmt.Sprintf("t=%d,v1=%s", time.Now().Unix(), signInbound(largeMailInboundSecret, time.Now().Unix(), "", nil))},
		"recipient that is no address": {InboundRecipientHeader: "hello",
			InboundSignatureHeader: fmt.Sprintf("t=%d,v1=%s", time.Now().Unix(), signInbound(largeMailInboundSecret, time.Now().Unix(), "hello", nil))},
	} {
		request := httptest.NewRequest(http.MethodPost, "/inbound-mail-messages", unreadableBody{t})
		request.ContentLength = 30 << 20
		for key, value := range headers {
			request.Header.Set(key, value)
		}
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, request)
		if recorder.Code != http.StatusUnauthorized || !strings.Contains(recorder.Body.String(), domain.CodeMailInboundSignature) {
			t.Errorf("%s = %d %s; want 401 %s", name, recorder.Code, recorder.Body.String(), domain.CodeMailInboundSignature)
		}
	}
}

func TestInboundDisabledIsRefusedBeforeTheBodyIsRead(t *testing.T) {
	fixture := newHandlerFixtureWith(t, nil, Settings{Domain: "mail.example", InboundTolerance: 5 * time.Minute})
	handler := NewHandler(fixture.service)
	router := gin.New()
	large := middleware.NewLargeBodyRoutes()
	large.AllowDeferred(http.MethodPost, "/inbound-mail-messages", maxInboundBodyBytes, handler.inboundBodyBudget())
	router.Use(middleware.BodyLimitWithConfig(middleware.BodyLimitConfig{MaxSize: 10 << 20, LargeRoutes: large}))
	router.POST("/inbound-mail-messages", handler.ReceiveInbound)
	request := httptest.NewRequest(http.MethodPost, "/inbound-mail-messages", unreadableBody{t})
	request.ContentLength = 30 << 20
	signInboundRequest(request, "hello@mail.example", nil)
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusServiceUnavailable || !strings.Contains(recorder.Body.String(), domain.CodeMailInboundDisabled) {
		t.Fatalf("inbound off = %d %s; want 503 %s", recorder.Code, recorder.Body.String(), domain.CodeMailInboundDisabled)
	}
}

// TestInboundDeliveriesCannotKeepSendsWaiting: inbound mail has a budget of its own. While
// deliveries that look genuine fill it and arrive slowly, a send with files is admitted at once.
func TestInboundDeliveriesCannotKeepSendsWaiting(t *testing.T) {
	fixture := newHandlerFixtureWith(t, membership(domain.OrganizationRoleOwner), Settings{
		Domain: "mail.example", DailySendLimit: 100, InboundSecret: largeMailInboundSecret, InboundTolerance: 5 * time.Minute,
	})
	handler := NewHandler(fixture.service)
	// Each budget holds one 2 MiB body, and gives up waiting after 20 ms.
	handler.largeBodies = middleware.NewBodyBudget(4<<20, 20*time.Millisecond)
	handler.inboundBodies = middleware.NewBodyBudget(2<<20, 20*time.Millisecond)
	router := gin.New()
	large := middleware.NewLargeBodyRoutes()
	large.Allow(http.MethodPost, "/mailboxes/:mailbox_id/messages", maxSendBodyBytes, handler.largeBodyBudget())
	large.AllowDeferred(http.MethodPost, "/inbound-mail-messages", maxInboundBodyBytes, handler.inboundBodyBudget())
	router.Use(middleware.BodyLimitWithConfig(middleware.BodyLimitConfig{MaxSize: 1 << 20, LargeRoutes: large}))
	router.Use(func(c *gin.Context) {
		c.Request = c.Request.WithContext(domain.WithOrganizationContext(c.Request.Context(), *membership(domain.OrganizationRoleOwner)))
		c.Next()
	})
	router.POST("/mailboxes/:mailbox_id/messages", handler.SendMessage)
	router.POST("/inbound-mail-messages", handler.ReceiveInbound)
	if _, err := fixture.service.CreateMailbox(t.Context(), as(7), sharedWithHandlerUser("hello")); err != nil {
		t.Fatalf("CreateMailbox: %v", err)
	}

	// A slow delivery: its headers pass, it is admitted, and then its body never arrives.
	slowBody, slowWriter := io.Pipe()
	reading := make(chan struct{})
	slowDone := make(chan int, 1)
	go func() {
		request := httptest.NewRequest(http.MethodPost, "/inbound-mail-messages", &signalOnRead{Reader: slowBody, started: reading})
		request.ContentLength = 2 << 20
		signInboundRequest(request, "hello@mail.example", nil)
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, request)
		slowDone <- recorder.Code
	}()
	<-reading

	// The inbound budget is full: another delivery is turned away with Retry-After.
	second := httptest.NewRequest(http.MethodPost, "/inbound-mail-messages", bytes.NewReader(make([]byte, 2<<20)))
	signInboundRequest(second, "hello@mail.example", nil)
	refused := httptest.NewRecorder()
	router.ServeHTTP(refused, second)
	if refused.Code != http.StatusServiceUnavailable || refused.Header().Get("Retry-After") == "" {
		t.Fatalf("second delivery = %d %s; want 503 with Retry-After", refused.Code, refused.Body.String())
	}

	// A send with 2 MiB of files is admitted and stored at once all the same.
	content := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{'z'}, 2<<20))
	send := httptest.NewRequest(http.MethodPost, "/mailboxes/1/messages", strings.NewReader(fmt.Sprintf(
		`{"to":["bob@example.com"],"subject":"Files","text":"Body","attachments":[{"filename":"big.bin","content":%q}]}`, content)))
	send.Header.Set("Content-Type", "application/json")
	started := time.Now()
	sent := httptest.NewRecorder()
	router.ServeHTTP(sent, send)
	if sent.Code != http.StatusCreated {
		t.Fatalf("send while inbound is full = %d %s; want 201", sent.Code, sent.Body.String()[:min(300, sent.Body.Len())])
	}
	if waited := time.Since(started); waited > 5*time.Second {
		t.Fatalf("send waited %s behind inbound deliveries", waited)
	}

	_ = slowWriter.CloseWithError(io.ErrUnexpectedEOF)
	if code := <-slowDone; code == http.StatusCreated || code == http.StatusOK {
		t.Fatalf("the cut delivery = %d; it must not be stored", code)
	}
	// Its share came back: the next delivery is read, and fails on its signature, not on room.
	third := httptest.NewRequest(http.MethodPost, "/inbound-mail-messages", bytes.NewReader(make([]byte, 2<<20)))
	signInboundRequest(third, "hello@mail.example", nil)
	after := httptest.NewRecorder()
	router.ServeHTTP(after, third)
	if after.Code != http.StatusUnauthorized {
		t.Fatalf("delivery after the slow one ended = %d %s; want 401", after.Code, after.Body.String())
	}
}

// signalOnRead closes started when the body is first read, which is after it was admitted.
type signalOnRead struct {
	io.Reader
	started chan struct{}
	once    sync.Once
}

func (r *signalOnRead) Read(p []byte) (int, error) {
	r.once.Do(func() { close(r.started) })
	return r.Reader.Read(p)
}
