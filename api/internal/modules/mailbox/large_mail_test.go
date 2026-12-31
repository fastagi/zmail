package mailbox

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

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
	fixture := newHandlerFixtureWith(t, membership(domain.OrganizationRoleOwner), Settings{
		Domain: "mail.example", DailySendLimit: 100, InboundSecret: strings.Repeat("s", 32),
	})
	handler := NewHandler(fixture.service)
	router := gin.New()
	large := middleware.NewLargeBodyRoutes()
	large.Allow(http.MethodPost, "/mailboxes/:mailbox_id/messages", maxSendBodyBytes, handler.largeBodyBudget())
	large.Allow(http.MethodPost, "/inbound-mail-messages", maxInboundBodyBytes, handler.largeBodyBudget())
	router.Use(middleware.BodyLimitWithConfig(middleware.BodyLimitConfig{MaxSize: 10 << 20, LargeRoutes: large}))
	router.Use(func(c *gin.Context) {
		c.Request = c.Request.WithContext(domain.WithOrganizationContext(c.Request.Context(), *membership(domain.OrganizationRoleOwner)))
		c.Next()
	})
	router.POST("/mailboxes/:mailbox_id/messages", handler.SendMessage)
	router.POST("/inbound-mail-messages", handler.ReceiveInbound)
	return fixture, router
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
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, request)
		return recorder
	}
	if over := deliver(MaxInboundBytes + 1); over.Code != http.StatusRequestEntityTooLarge || !strings.Contains(over.Body.String(), domain.CodeMailInboundTooLarge) {
		t.Fatalf("40 MiB + 1 = %d %s; want 413 %s", over.Code, over.Body.String(), domain.CodeMailInboundTooLarge)
	}
	// At the limit the body is read whole; it then fails on its missing signature, not its size.
	if at := deliver(MaxInboundBytes); at.Code == http.StatusRequestEntityTooLarge {
		t.Fatalf("40 MiB = %d %s; the size itself must be accepted", at.Code, at.Body.String())
	}
}
