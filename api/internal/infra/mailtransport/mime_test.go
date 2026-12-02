package mailtransport

import (
	"bytes"
	"encoding/base64"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	netmail "net/mail"
	"strings"
	"testing"
	"time"
)

func TestBuildMIMEMessage_HeadersThreadingAndBccExclusion(t *testing.T) {
	now := time.Date(2026, 6, 15, 10, 30, 0, 0, time.UTC)
	raw, err := BuildMIMEMessage(Message{
		FromAddress: "alice@mail.example.com",
		FromName:    "Alice",
		To:          []string{"bob@example.com", "dan@example.com"},
		Cc:          []string{"carol@example.com"},
		Bcc:         []string{"secret@example.com"},
		Subject:     "Hello 世界",
		TextBody:    "Plain text body",
		MessageID:   "ignored-when-override-provided@mail.example.com",
		InReplyTo:   "parent@example.com",
		References:  []string{"root@example.com", "parent@example.com"},
		Headers: map[string]string{
			"List-Unsubscribe": "<https://mail.example.com/unsub/1>",
			"X-Custom-Order":   "first",
			"Bcc":              "forged-bcc@example.com",
			"Message-ID":       "<forged@evil.test>",
			"In-Reply-To":      "<forged-reply@evil.test>",
			"References":       "<forged-ref@evil.test>",
		},
	}, "chosen-id@mail.example.com", now)
	if err != nil {
		t.Fatalf("BuildMIMEMessage: %v", err)
	}

	if strings.Contains(string(raw), "secret@example.com") || strings.Contains(string(raw), "forged-bcc@example.com") {
		t.Fatalf("Bcc address leaked into raw MIME:\n%s", string(raw))
	}

	parsed, err := netmail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("net/mail.ReadMessage: %v", err)
	}
	if got := parsed.Header.Get("From"); got != `"Alice" <alice@mail.example.com>` {
		t.Fatalf("From = %q", got)
	}
	if got := parsed.Header.Get("To"); got != "bob@example.com, dan@example.com" {
		t.Fatalf("To = %q", got)
	}
	if got := parsed.Header.Get("Cc"); got != "carol@example.com" {
		t.Fatalf("Cc = %q", got)
	}
	if got := parsed.Header.Get("Bcc"); got != "" {
		t.Fatalf("Bcc header must be absent, got %q", got)
	}
	decodedSubject, err := new(mime.WordDecoder).DecodeHeader(parsed.Header.Get("Subject"))
	if err != nil || decodedSubject != "Hello 世界" {
		t.Fatalf("decoded Subject = %q, err = %v", decodedSubject, err)
	}
	if got := parsed.Header.Get("Message-ID"); got != "<chosen-id@mail.example.com>" {
		t.Fatalf("Message-ID = %q", got)
	}
	if got := parsed.Header.Get("In-Reply-To"); got != "<parent@example.com>" {
		t.Fatalf("In-Reply-To = %q", got)
	}
	if got := parsed.Header.Get("References"); got != "<root@example.com> <parent@example.com>" {
		t.Fatalf("References = %q", got)
	}
	if got := parsed.Header.Get("List-Unsubscribe"); got != "<https://mail.example.com/unsub/1>" {
		t.Fatalf("List-Unsubscribe = %q", got)
	}
	if got := parsed.Header.Get("X-Custom-Order"); got != "first" {
		t.Fatalf("X-Custom-Order = %q", got)
	}
	if got := parsed.Header.Get("MIME-Version"); got != "1.0" {
		t.Fatalf("MIME-Version = %q", got)
	}
	if got := parsed.Header.Get("Date"); got != "Mon, 15 Jun 2026 10:30:00 +0000" {
		t.Fatalf("Date = %q", got)
	}

	body, err := io.ReadAll(quotedprintable.NewReader(parsed.Body))
	if err != nil {
		t.Fatalf("read plain body: %v", err)
	}
	if string(body) != "Plain text body" {
		t.Fatalf("body = %q", string(body))
	}
}

func TestBuildMIMEMessage_MultipartAlternative(t *testing.T) {
	raw, err := BuildMIMEMessage(Message{
		FromAddress: "sender@mail.example.com",
		To:          []string{"bob@example.com"},
		Subject:     "Alt",
		TextBody:    "Hello plain = 100%",
		HTMLBody:    "<p>Hello <b>HTML</b></p>",
	}, "alt-1@mail.example.com", time.Unix(1700000000, 0).UTC())
	if err != nil {
		t.Fatalf("BuildMIMEMessage: %v", err)
	}

	parsed, err := netmail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("ReadMessage: %v", err)
	}
	mediaType, params, err := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/alternative" {
		t.Fatalf("Content-Type = %q, err = %v", parsed.Header.Get("Content-Type"), err)
	}

	mr := multipart.NewReader(parsed.Body, params["boundary"])
	part1, err := mr.NextPart()
	if err != nil {
		t.Fatalf("NextPart(text): %v", err)
	}
	if !strings.HasPrefix(part1.Header.Get("Content-Type"), "text/plain") {
		t.Fatalf("part1 Content-Type = %q", part1.Header.Get("Content-Type"))
	}
	textBytes, err := io.ReadAll(quotedprintable.NewReader(part1))
	if err != nil || string(textBytes) != "Hello plain = 100%" {
		t.Fatalf("text part = %q, err = %v", string(textBytes), err)
	}

	part2, err := mr.NextPart()
	if err != nil {
		t.Fatalf("NextPart(html): %v", err)
	}
	if !strings.HasPrefix(part2.Header.Get("Content-Type"), "text/html") {
		t.Fatalf("part2 Content-Type = %q", part2.Header.Get("Content-Type"))
	}
	htmlBytes, err := io.ReadAll(quotedprintable.NewReader(part2))
	if err != nil || string(htmlBytes) != "<p>Hello <b>HTML</b></p>" {
		t.Fatalf("html part = %q, err = %v", string(htmlBytes), err)
	}

	if _, err := mr.NextPart(); err != io.EOF {
		t.Fatalf("expected EOF after 2 alternative parts, got %v", err)
	}
}

func TestBuildMIMEMessage_MultipartMixedWithRegularAndInlineAttachments(t *testing.T) {
	pdfBytes := []byte("%PDF-1.4\nhello pdf attachment content")
	pngBytes := []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a}

	raw, err := BuildMIMEMessage(Message{
		FromAddress: "sender@mail.example.com",
		To:          []string{"bob@example.com"},
		Subject:     "With Attachments",
		TextBody:    "Fallback text",
		HTMLBody:    `<p>Logo: <img src="cid:logo@zmail.test"></p>`,
		Attachments: []Attachment{
			{
				Filename:    "report.pdf",
				ContentType: "application/pdf",
				Content:     pdfBytes,
				ContentID:   "ignored-for-regular@zmail.test",
				Inline:      false,
			},
			{
				Filename:    "logo.png",
				ContentType: "image/png",
				Content:     pngBytes,
				ContentID:   "logo@zmail.test",
				Inline:      true,
			},
		},
	}, "mixed-1@mail.example.com", time.Unix(1700000000, 0).UTC())
	if err != nil {
		t.Fatalf("BuildMIMEMessage: %v", err)
	}

	parsed, err := netmail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("ReadMessage: %v", err)
	}
	mediaType, params, err := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/mixed" {
		t.Fatalf("Content-Type = %q, err = %v", parsed.Header.Get("Content-Type"), err)
	}

	mr := multipart.NewReader(parsed.Body, params["boundary"])

	// Part 1: multipart/alternative body
	bodyPart, err := mr.NextPart()
	if err != nil {
		t.Fatalf("NextPart(body): %v", err)
	}
	bodyType, _, err := mime.ParseMediaType(bodyPart.Header.Get("Content-Type"))
	if err != nil || bodyType != "multipart/alternative" {
		t.Fatalf("body part Content-Type = %q, err = %v", bodyPart.Header.Get("Content-Type"), err)
	}

	// Part 2: regular PDF attachment
	pdfPart, err := mr.NextPart()
	if err != nil {
		t.Fatalf("NextPart(pdf): %v", err)
	}
	pdfType, pdfParams, err := mime.ParseMediaType(pdfPart.Header.Get("Content-Type"))
	if err != nil || pdfType != "application/pdf" || pdfParams["name"] != "report.pdf" {
		t.Fatalf("pdf Content-Type = %q", pdfPart.Header.Get("Content-Type"))
	}
	pdfDisp, pdfDispParams, err := mime.ParseMediaType(pdfPart.Header.Get("Content-Disposition"))
	if err != nil || pdfDisp != "attachment" || pdfDispParams["filename"] != "report.pdf" {
		t.Fatalf("pdf Content-Disposition = %q", pdfPart.Header.Get("Content-Disposition"))
	}
	if cid := pdfPart.Header.Get("Content-ID"); cid != "" {
		t.Fatalf("non-inline attachment should not have Content-ID, got %q", cid)
	}
	pdfRaw, err := io.ReadAll(pdfPart)
	if err != nil {
		t.Fatalf("read pdf part: %v", err)
	}
	pdfDecoded, err := base64.StdEncoding.DecodeString(strings.ReplaceAll(strings.TrimSpace(string(pdfRaw)), "\r\n", ""))
	if err != nil || !bytes.Equal(pdfDecoded, pdfBytes) {
		t.Fatalf("pdf decoded mismatch: %q, err=%v", pdfDecoded, err)
	}

	// Part 3: inline PNG attachment with CID
	pngPart, err := mr.NextPart()
	if err != nil {
		t.Fatalf("NextPart(png): %v", err)
	}
	pngType, pngParams, err := mime.ParseMediaType(pngPart.Header.Get("Content-Type"))
	if err != nil || pngType != "image/png" || pngParams["name"] != "logo.png" {
		t.Fatalf("png Content-Type = %q", pngPart.Header.Get("Content-Type"))
	}
	pngDisp, pngDispParams, err := mime.ParseMediaType(pngPart.Header.Get("Content-Disposition"))
	if err != nil || pngDisp != "inline" || pngDispParams["filename"] != "logo.png" {
		t.Fatalf("png Content-Disposition = %q", pngPart.Header.Get("Content-Disposition"))
	}
	if cid := pngPart.Header.Get("Content-ID"); cid != "<logo@zmail.test>" {
		t.Fatalf("inline Content-ID = %q; want <logo@zmail.test>", cid)
	}
	pngRaw, err := io.ReadAll(pngPart)
	if err != nil {
		t.Fatalf("read png part: %v", err)
	}
	pngDecoded, err := base64.StdEncoding.DecodeString(strings.ReplaceAll(strings.TrimSpace(string(pngRaw)), "\r\n", ""))
	if err != nil || !bytes.Equal(pngDecoded, pngBytes) {
		t.Fatalf("png decoded mismatch: %v, err=%v", pngDecoded, err)
	}

	if _, err := mr.NextPart(); err != io.EOF {
		t.Fatalf("expected EOF after 3 parts, got %v", err)
	}
}

func TestBuildMIMEMessage_RejectsHeaderInjection(t *testing.T) {
	cases := []struct {
		name string
		msg  Message
	}{
		{
			name: "subject CRLF injection",
			msg: Message{
				FromAddress: "a@mail.example.com",
				To:          []string{"b@example.com"},
				Subject:     "Hello\r\nBcc: evil@example.com",
				TextBody:    "body",
			},
		},
		{
			name: "custom header value CRLF injection",
			msg: Message{
				FromAddress: "a@mail.example.com",
				To:          []string{"b@example.com"},
				Subject:     "Hello",
				TextBody:    "body",
				Headers:     map[string]string{"X-Test": "ok\nBcc: evil@example.com"},
			},
		},
		{
			name: "custom header name colon injection",
			msg: Message{
				FromAddress: "a@mail.example.com",
				To:          []string{"b@example.com"},
				Subject:     "Hello",
				TextBody:    "body",
				Headers:     map[string]string{"X-Bad:Name": "ok"},
			},
		},
		{
			name: "from address CRLF injection",
			msg: Message{
				FromAddress: "a@mail.example.com\r\nBcc: evil@example.com",
				To:          []string{"b@example.com"},
				Subject:     "Hello",
				TextBody:    "body",
			},
		},
		{
			name: "to address CRLF injection",
			msg: Message{
				FromAddress: "a@mail.example.com",
				To:          []string{"b@example.com\r\nX-Injected: 1"},
				Subject:     "Hello",
				TextBody:    "body",
			},
		},
		{
			name: "attachment filename CRLF injection",
			msg: Message{
				FromAddress: "a@mail.example.com",
				To:          []string{"b@example.com"},
				Subject:     "Hello",
				TextBody:    "body",
				Attachments: []Attachment{{Filename: "a.pdf\r\nX-Injected: 1", ContentType: "application/pdf", Content: []byte("x")}},
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := BuildMIMEMessage(tc.msg, "id@mail.example.com", time.Now().UTC()); err == nil {
				t.Fatalf("expected error for %s, got nil", tc.name)
			}
		})
	}
}
