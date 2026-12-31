package mailtransport

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/fastagi/zmail/api/internal/infra/config"
)

// countingDoer records how many requests reach the provider and answers each with body.
type countingDoer struct {
	calls    int
	deadline time.Duration
	body     string
}

func (d *countingDoer) Do(request *http.Request) (*http.Response, error) {
	d.calls++
	if at, ok := request.Context().Deadline(); ok {
		d.deadline = time.Until(at)
	}
	_, _ = io.Copy(io.Discard, request.Body)
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(d.body)), Header: http.Header{}}, nil
}

func fileMessage(size int) Message {
	return Message{
		FromAddress: "a@mail.example", To: []string{"b@example.com"}, Subject: "files", TextBody: "see attached",
		Attachments: []Attachment{{Filename: "data.bin", ContentType: "application/octet-stream", Content: bytes.Repeat([]byte{'x'}, size)}},
	}
}

// TestCloudflareRefusesAMessageOverItsLimitWithoutUploading: 25 MiB of files is 34 MiB encoded,
// more than Cloudflare carries; 17 MiB fits.
func TestCloudflareRefusesAMessageOverItsLimitWithoutUploading(t *testing.T) {
	doer := &countingDoer{body: `{"success":true,"result":{"message_id":"m-1","queued":["b@example.com"]}}`}
	transport := newCloudflare(config.MailboxConfig{CloudflareAccountID: "acc", CloudflareAPIToken: "token", RequestTimeout: 15 * time.Second}, doer, "https://cf.test")

	_, err := transport.Send(context.Background(), fileMessage(25<<20))
	var refused *Error
	if !errors.As(err, &refused) || !refused.TooLarge || !refused.Permanent || refused.Code != FailureMessageTooLarge {
		t.Fatalf("25 MiB of files = %v; want a permanent %s", err, FailureMessageTooLarge)
	}
	if !IsTooLarge(err) || !ShouldFailover(err) {
		t.Fatalf("too large must be recognizable and eligible for the alternate provider: %v", err)
	}
	if doer.calls != 0 {
		t.Fatalf("provider calls = %d; a message measured too large must not be uploaded", doer.calls)
	}

	if _, err = transport.Send(context.Background(), fileMessage(17<<20)); err != nil {
		t.Fatalf("17 MiB of files: %v", err)
	}
	if doer.calls != 1 {
		t.Fatalf("provider calls = %d; want 1", doer.calls)
	}
	// 17 MiB of files is a payload of about 22 MiB: the deadline grows by a second per MiB.
	if doer.deadline < 35*time.Second || doer.deadline > 40*time.Second {
		t.Fatalf("deadline of a large send = %s; want the 15 s base plus about 22 s", doer.deadline)
	}
}

// TestSESCarriesTheLargestAttachmentSetAndRefusesMore: 25 MiB of files (the product limit) fits
// SES's 40 MB; 30 MiB does not.
func TestSESCarriesTheLargestAttachmentSetAndRefusesMore(t *testing.T) {
	client := &recordingSESClient{}
	transport := NewSESWithClient(client, "")
	if _, err := transport.Send(context.Background(), fileMessage(25<<20)); err != nil {
		t.Fatalf("25 MiB of files: %v", err)
	}
	if client.calls != 1 || client.size > SESMaxMessageBytes {
		t.Fatalf("calls = %d, raw size = %d; want one message within %d bytes", client.calls, client.size, SESMaxMessageBytes)
	}
	_, err := transport.Send(context.Background(), fileMessage(30<<20))
	if !IsTooLarge(err) || client.calls != 1 {
		t.Fatalf("30 MiB of files = %v after %d calls; want too large and no upload", err, client.calls)
	}
}

type recordingSESClient struct {
	calls int
	size  int
}

func (c *recordingSESClient) SendRawEmail(_ context.Context, input SESRawEmailInput) (SESRawEmailOutput, error) {
	c.calls++
	c.size = len(input.RawMIME)
	return SESRawEmailOutput{MessageID: "ses-1"}, nil
}

func TestRouteSendTriesTheAlternateForAMessageTooLargeForThePrimary(t *testing.T) {
	message := fileMessage(1)
	for policy, wantAlternate := range map[string]int{
		PolicyCloudflareThenSES: 1,
		PolicyRoundRobin:        1,
		PolicyCloudflare:        0,
	} {
		primary := &stubTransport{provider: "cloudflare", err: tooLarge()}
		alternate := &stubTransport{provider: "ses"}
		result, err := RouteSend(context.Background(), policy, primary, alternate, message)
		if alternate.calls != wantAlternate {
			t.Errorf("%s: alternate calls = %d; want %d", policy, alternate.calls, wantAlternate)
		}
		if wantAlternate == 1 && (err != nil || result.Provider != "ses") {
			t.Errorf("%s: result = %+v, %v; want the alternate's", policy, result, err)
		}
		if wantAlternate == 0 && !IsTooLarge(err) {
			t.Errorf("%s: error = %v; want too large", policy, err)
		}
	}
}

// TestSESPayloadEqualsTheMarshalledRequest: writing the raw message into the envelope gives the
// JSON that marshalling the whole request would.
func TestSESPayloadEqualsTheMarshalledRequest(t *testing.T) {
	raw := []byte("From: a@mail.example\r\nSubject: \"Data\":\"\" in a header\r\n\r\nbody with \"quotes\"\r\n")
	request := sesSendEmailRequest{
		FromEmailAddress:     `"Data":""@mail.example`,
		Destination:          &sesDestination{ToAddresses: []string{"b@example.com"}},
		Content:              sesEmailContent{Raw: &sesRawMessage{}},
		ConfigurationSetName: "set",
	}
	envelope, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	payload, err := sesPayload(envelope, raw)
	if err != nil {
		t.Fatal(err)
	}
	request.Content.Raw.Data = base64.StdEncoding.EncodeToString(raw)
	want, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(payload, want) {
		t.Fatalf("payload = %s\nwant      %s", payload, want)
	}
}
