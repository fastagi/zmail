package mailbox

import (
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"

	"github.com/fastagi/zmail/api/internal/domain"
)

func crlf(lines ...string) []byte {
	return []byte(strings.Join(lines, "\r\n"))
}

func TestParseMailPlainText(t *testing.T) {
	parsed, err := parseMail(crlf(
		"From: Alice Example <Alice@Sender.Test>",
		"To: hello@mail.example, Other <other@mail.example>",
		"Cc: copy@mail.example",
		"Subject: Plain   subject",
		"Message-ID: <m1@sender.test>",
		"In-Reply-To: <m0@mail.example> <ignored@x.y>",
		"",
		"Hello there.",
	))
	if err != nil {
		t.Fatalf("parseMail: %v", err)
	}
	if parsed.FromAddress != "alice@sender.test" || parsed.FromName != "Alice Example" {
		t.Fatalf("from = %q %q", parsed.FromAddress, parsed.FromName)
	}
	if len(parsed.To) != 2 || parsed.To[1] != "other@mail.example" || len(parsed.Cc) != 1 {
		t.Fatalf("recipients = %v %v", parsed.To, parsed.Cc)
	}
	if parsed.Subject != "Plain subject" || parsed.MessageID != "m1@sender.test" || parsed.InReplyTo != "m0@mail.example" {
		t.Fatalf("headers = %+v", parsed)
	}
	if parsed.TextBody != "Hello there." || parsed.HTMLBody != "" {
		t.Fatalf("bodies = %q %q", parsed.TextBody, parsed.HTMLBody)
	}
}

func TestParseMailMultipartSkipsAttachmentsAndDecodesParts(t *testing.T) {
	htmlBody := base64.StdEncoding.EncodeToString([]byte("<p>Hi <b>there</b></p>"))
	parsed, err := parseMail(crlf(
		"From: alice@sender.test",
		"To: hello@mail.example",
		"Subject: =?UTF-8?B?5L2g5aW9?=",
		"MIME-Version: 1.0",
		`Content-Type: multipart/mixed; boundary="outer"`,
		"",
		"--outer",
		`Content-Type: multipart/alternative; boundary="inner"`,
		"",
		"--inner",
		"Content-Type: text/plain; charset=utf-8",
		"Content-Transfer-Encoding: quoted-printable",
		"",
		"caf=C3=A9 costs 5=E2=82=AC",
		"--inner",
		"Content-Type: text/html; charset=utf-8",
		"Content-Transfer-Encoding: base64",
		"",
		htmlBody[:10],
		htmlBody[10:],
		"--inner--",
		"--outer",
		"Content-Type: text/plain",
		`Content-Disposition: attachment; filename="notes.txt"`,
		"",
		"attachment text must not become the body",
		"--outer--",
		"",
	))
	if err != nil {
		t.Fatalf("parseMail: %v", err)
	}
	if parsed.Subject != "你好" {
		t.Fatalf("subject = %q", parsed.Subject)
	}
	if parsed.TextBody != "café costs 5€" {
		t.Fatalf("text = %q", parsed.TextBody)
	}
	if parsed.HTMLBody != "<p>Hi <b>there</b></p>" {
		t.Fatalf("html = %q", parsed.HTMLBody)
	}
}

func TestParseMailConvertsLegacyCharsets(t *testing.T) {
	gbk, err := simplifiedchinese.GBK.NewEncoder().String("你好，世界")
	if err != nil {
		t.Fatalf("encode GBK: %v", err)
	}
	raw := append(crlf(
		"From: alice@sender.test",
		"To: hello@mail.example",
		"Subject: =?GBK?B?"+base64.StdEncoding.EncodeToString([]byte(gbk))+"?=",
		"Content-Type: text/plain; charset=gbk",
		"",
		"",
	), []byte(gbk)...)

	parsed, err := parseMail(raw)
	if err != nil {
		t.Fatalf("parseMail: %v", err)
	}
	if parsed.Subject != "你好，世界" || parsed.TextBody != "你好，世界" {
		t.Fatalf("subject = %q, text = %q", parsed.Subject, parsed.TextBody)
	}
}

func TestParseMailProducesStorableText(t *testing.T) {
	body := strings.Repeat("好", domain.MaxMailBodyBytes) // three bytes per rune, over the limit
	parsed, err := parseMail(append(crlf(
		"From: alice@sender.test",
		"Subject: bad\x00bytes \xff here",
		"Content-Type: text/plain; charset=utf-8",
		"",
		"",
	), []byte(body+"\x00\xff")...))
	if err != nil {
		t.Fatalf("parseMail: %v", err)
	}
	if len(parsed.TextBody) > domain.MaxMailBodyBytes || !utf8.ValidString(parsed.TextBody) {
		t.Fatalf("text body is %d bytes, valid UTF-8 = %v", len(parsed.TextBody), utf8.ValidString(parsed.TextBody))
	}
	if strings.ContainsRune(parsed.TextBody, 0) || strings.ContainsRune(parsed.Subject, 0) || !utf8.ValidString(parsed.Subject) {
		t.Fatalf("NUL or invalid UTF-8 survived: subject %q", parsed.Subject)
	}
}

func TestParseMailRejectsGarbage(t *testing.T) {
	if _, err := parseMail([]byte("no header separator at all")); !errors.Is(err, ErrMailInboundUnparseable) {
		t.Fatalf("error = %v; want ErrMailInboundUnparseable", err)
	}
}

func TestParseReferencesHeader(t *testing.T) {
	parsed, err := parseMail(crlf(
		"From: alice@sender.test",
		"Subject: Re: Hi",
		"Message-ID: <m3@sender.test>",
		"In-Reply-To: <m2@mail.example>",
		"References: <m0@mail.example>",
		" <m1@sender.test>\t<m0@mail.example> not-an-id <bad id@x> <m2@mail.example>",
		"",
		"Reply.",
	))
	if err != nil {
		t.Fatalf("parseMail: %v", err)
	}
	want := []string{"m0@mail.example", "m1@sender.test", "m2@mail.example"}
	if strings.Join(parsed.References, " ") != strings.Join(want, " ") {
		t.Fatalf("References = %v; want %v (unfolded, deduplicated, invalid ids dropped)", parsed.References, want)
	}

	cases := []struct {
		name string
		raw  string
		want []string
	}{
		{"empty", "", nil},
		{"no brackets", "a@x.test b@x.test", []string{"a@x.test", "b@x.test"}},
		{"commas", "<a@x.test>,<b@x.test>", []string{"a@x.test", "b@x.test"}},
		{"garbage", "hello world", nil},
	}
	for _, tc := range cases {
		if got := parseReferences(tc.raw); strings.Join(got, " ") != strings.Join(tc.want, " ") {
			t.Fatalf("%s: parseReferences(%q) = %v; want %v", tc.name, tc.raw, got, tc.want)
		}
	}

	var long []string
	for i := 0; i < 30; i++ {
		long = append(long, fmt.Sprintf("<r%d@x.test>", i))
	}
	got := parseReferences(strings.Join(long, " "))
	if len(got) != maxMailReferences || got[0] != "r10@x.test" || got[len(got)-1] != "r29@x.test" {
		t.Fatalf("long chain = %v; want the last %d ids", got, maxMailReferences)
	}
}

func TestParseMailRejectsMultipleFromHeaders(t *testing.T) {
	raw := crlf(
		"From: CEO <ceo@victim.example>",
		"from: attacker@evil.example",
		"To: hello@mail.example",
		"Subject: Urgent wire",
		"",
		"Please send funds.",
	)
	if parsed, err := parseMail(raw); !errors.Is(err, ErrMailInboundUnparseable) {
		t.Fatalf("parseMail with duplicate From = (%+v, %v); want ErrMailInboundUnparseable", parsed, err)
	}

	_, err := parseSubmission(raw)
	var submitErr *domain.MailClientSubmitError
	if !errors.As(err, &submitErr) || submitErr.Kind != domain.MailClientSubmitInvalid {
		t.Fatalf("parseSubmission with duplicate From = %v; want MailClientSubmitInvalid", err)
	}

	gmailMsg := gmailMessage{
		ID: "gm-dup-from",
		Payload: gmailMessagePart{
			Headers: []struct {
				Name  string `json:"name"`
				Value string `json:"value"`
			}{
				{Name: "From", Value: "ceo@victim.example"},
				{Name: "FROM", Value: "attacker@evil.example"},
				{Name: "Subject", Value: "Urgent"},
			},
		},
	}
	if ext := gmailMsg.external(); ext.FromAddress != "" || ext.FromName != "" {
		t.Fatalf("gmail external with duplicate From = (%q, %q); want empty", ext.FromAddress, ext.FromName)
	}
}

