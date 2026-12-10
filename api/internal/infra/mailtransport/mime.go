package mailtransport

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	netmail "net/mail"
	"net/textproto"
	"sort"
	"strings"
	"time"
)

const mimeBase64LineLength = 76

// BuildMIMEMessage builds an RFC 5322 raw MIME message suitable for raw SMTP/SES submission.
// Blind-copy recipients (Bcc) are never written into message headers.
func BuildMIMEMessage(mail Message, messageID string, now time.Time) ([]byte, error) {
	if err := validateMIMEInputs(mail, messageID); err != nil {
		return nil, err
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}

	var buf bytes.Buffer
	writeHeader := func(name, value string) {
		buf.WriteString(name)
		buf.WriteString(": ")
		buf.WriteString(value)
		buf.WriteString("\r\n")
	}

	writeHeader("From", formatMIMEAddress(mail.FromName, mail.FromAddress))
	if len(mail.To) > 0 {
		writeHeader("To", strings.Join(mail.To, ", "))
	}
	if len(mail.Cc) > 0 {
		writeHeader("Cc", strings.Join(mail.Cc, ", "))
	}
	writeHeader("Subject", mime.QEncoding.Encode("utf-8", mail.Subject))
	writeHeader("Date", now.UTC().Format(time.RFC1123Z))

	id := normalizeProviderMessageID(messageID)
	if id == "" {
		id = normalizeProviderMessageID(mail.MessageID)
	}
	if id != "" {
		writeHeader("Message-ID", "<"+id+">")
	}

	references := mail.References
	if mail.InReplyTo != "" {
		inReplyTo := normalizeProviderMessageID(mail.InReplyTo)
		if inReplyTo == "" {
			return nil, fmt.Errorf("invalid In-Reply-To header")
		}
		writeHeader("In-Reply-To", "<"+inReplyTo+">")
		if len(references) == 0 {
			references = []string{inReplyTo}
		}
	}
	if len(references) > 0 {
		bracketed := make([]string, 0, len(references))
		for _, ref := range references {
			cleaned := normalizeProviderMessageID(ref)
			if cleaned == "" {
				return nil, fmt.Errorf("invalid References header entry")
			}
			bracketed = append(bracketed, "<"+cleaned+">")
		}
		writeHeader("References", strings.Join(bracketed, " "))
	}

	extraNames := make([]string, 0, len(mail.Headers))
	for name := range mail.Headers {
		extraNames = append(extraNames, name)
	}
	sort.Strings(extraNames)
	for _, rawName := range extraNames {
		name := strings.TrimSpace(rawName)
		if name == "" {
			return nil, fmt.Errorf("empty header name")
		}
		switch strings.ToLower(name) {
		case "bcc", "message-id", "in-reply-to", "references",
			"from", "to", "cc", "subject", "date",
			"mime-version", "content-type", "content-transfer-encoding":
			continue
		}
		value := mail.Headers[rawName]
		if !isValidMIMEHeaderName(name) || hasCRLF(value) {
			return nil, fmt.Errorf("invalid header %q", name)
		}
		writeHeader(name, value)
	}

	writeHeader("MIME-Version", "1.0")

	if len(mail.Attachments) == 0 {
		if err := writeBodyHeadersAndContent(&buf, mail.TextBody, mail.HTMLBody); err != nil {
			return nil, err
		}
		return buf.Bytes(), nil
	}

	mixedBoundary, err := generateMIMEBoundary("mixed")
	if err != nil {
		return nil, err
	}
	writeHeader("Content-Type", fmt.Sprintf("multipart/mixed; boundary=%q", mixedBoundary))
	buf.WriteString("\r\n")

	mixedWriter := multipart.NewWriter(&buf)
	if err := mixedWriter.SetBoundary(mixedBoundary); err != nil {
		return nil, fmt.Errorf("set multipart/mixed boundary: %w", err)
	}

	if err := writeBodyPart(mixedWriter, mail.TextBody, mail.HTMLBody); err != nil {
		return nil, err
	}
	for _, att := range mail.Attachments {
		if err := writeAttachmentPart(mixedWriter, att); err != nil {
			return nil, err
		}
	}
	if err := mixedWriter.Close(); err != nil {
		return nil, fmt.Errorf("close multipart/mixed: %w", err)
	}
	return buf.Bytes(), nil
}

func validateMIMEInputs(mail Message, messageID string) error {
	if strings.TrimSpace(mail.FromAddress) == "" || hasCRLF(mail.FromAddress) || hasCRLF(mail.FromName) {
		return fmt.Errorf("invalid From address")
	}
	for _, addr := range mail.To {
		if strings.TrimSpace(addr) == "" || hasCRLF(addr) {
			return fmt.Errorf("invalid To address")
		}
	}
	for _, addr := range mail.Cc {
		if strings.TrimSpace(addr) == "" || hasCRLF(addr) {
			return fmt.Errorf("invalid Cc address")
		}
	}
	if hasCRLF(mail.Subject) {
		return fmt.Errorf("invalid Subject header")
	}
	if hasCRLF(messageID) || hasCRLF(mail.MessageID) || hasCRLF(mail.InReplyTo) {
		return fmt.Errorf("invalid message identifier")
	}
	for _, ref := range mail.References {
		if hasCRLF(ref) {
			return fmt.Errorf("invalid References entry")
		}
	}
	for name, value := range mail.Headers {
		trimmed := strings.TrimSpace(name)
		if trimmed == "" || !isValidMIMEHeaderName(trimmed) || hasCRLF(value) {
			return fmt.Errorf("invalid header %q", name)
		}
	}
	for _, att := range mail.Attachments {
		if hasCRLF(att.Filename) || hasCRLF(att.ContentType) || hasCRLF(att.ContentID) {
			return fmt.Errorf("invalid attachment metadata")
		}
	}
	return nil
}

func formatMIMEAddress(name, address string) string {
	address = strings.TrimSpace(address)
	name = strings.TrimSpace(name)
	if name == "" {
		return address
	}
	return (&netmail.Address{Name: name, Address: address}).String()
}

func writeBodyHeadersAndContent(buf *bytes.Buffer, textBody, htmlBody string) error {
	switch {
	case textBody != "" && htmlBody != "":
		altBoundary, err := generateMIMEBoundary("alt")
		if err != nil {
			return err
		}
		fmt.Fprintf(buf, "Content-Type: multipart/alternative; boundary=%q\r\n\r\n", altBoundary)
		return writeAlternativeParts(buf, altBoundary, textBody, htmlBody)
	case htmlBody != "":
		buf.WriteString("Content-Type: text/html; charset=\"utf-8\"\r\n")
		buf.WriteString("Content-Transfer-Encoding: quoted-printable\r\n\r\n")
		return writeQuotedPrintable(buf, htmlBody)
	default:
		buf.WriteString("Content-Type: text/plain; charset=\"utf-8\"\r\n")
		buf.WriteString("Content-Transfer-Encoding: quoted-printable\r\n\r\n")
		return writeQuotedPrintable(buf, textBody)
	}
}

func writeBodyPart(mixedWriter *multipart.Writer, textBody, htmlBody string) error {
	switch {
	case textBody != "" && htmlBody != "":
		altBoundary, err := generateMIMEBoundary("alt")
		if err != nil {
			return err
		}
		header := make(textproto.MIMEHeader)
		header.Set("Content-Type", fmt.Sprintf("multipart/alternative; boundary=%q", altBoundary))
		part, err := mixedWriter.CreatePart(header)
		if err != nil {
			return fmt.Errorf("create multipart/alternative part: %w", err)
		}
		var altBuf bytes.Buffer
		if writeAlternativePartsErr := writeAlternativeParts(&altBuf, altBoundary, textBody, htmlBody); writeAlternativePartsErr != nil {
			return writeAlternativePartsErr
		}
		_, err = part.Write(altBuf.Bytes())
		return err
	case htmlBody != "":
		header := make(textproto.MIMEHeader)
		header.Set("Content-Type", `text/html; charset="utf-8"`)
		header.Set("Content-Transfer-Encoding", "quoted-printable")
		part, err := mixedWriter.CreatePart(header)
		if err != nil {
			return fmt.Errorf("create html part: %w", err)
		}
		var qp bytes.Buffer
		if writeQuotedPrintableErr := writeQuotedPrintable(&qp, htmlBody); writeQuotedPrintableErr != nil {
			return writeQuotedPrintableErr
		}
		_, err = part.Write(qp.Bytes())
		return err
	default:
		header := make(textproto.MIMEHeader)
		header.Set("Content-Type", `text/plain; charset="utf-8"`)
		header.Set("Content-Transfer-Encoding", "quoted-printable")
		part, err := mixedWriter.CreatePart(header)
		if err != nil {
			return fmt.Errorf("create plain text part: %w", err)
		}
		var qp bytes.Buffer
		if writeQuotedPrintableErr2 := writeQuotedPrintable(&qp, textBody); writeQuotedPrintableErr2 != nil {
			return writeQuotedPrintableErr2
		}
		_, err = part.Write(qp.Bytes())
		return err
	}
}

func writeAlternativeParts(buf *bytes.Buffer, boundary, textBody, htmlBody string) error {
	altWriter := multipart.NewWriter(buf)
	if err := altWriter.SetBoundary(boundary); err != nil {
		return fmt.Errorf("set multipart/alternative boundary: %w", err)
	}

	textHeader := make(textproto.MIMEHeader)
	textHeader.Set("Content-Type", `text/plain; charset="utf-8"`)
	textHeader.Set("Content-Transfer-Encoding", "quoted-printable")
	textPart, err := altWriter.CreatePart(textHeader)
	if err != nil {
		return fmt.Errorf("create alternative text part: %w", err)
	}
	var textQP bytes.Buffer
	if writeQuotedPrintableErr3 := writeQuotedPrintable(&textQP, textBody); writeQuotedPrintableErr3 != nil {
		return writeQuotedPrintableErr3
	}
	if _, writeErr := textPart.Write(textQP.Bytes()); writeErr != nil {
		return writeErr
	}

	htmlHeader := make(textproto.MIMEHeader)
	htmlHeader.Set("Content-Type", `text/html; charset="utf-8"`)
	htmlHeader.Set("Content-Transfer-Encoding", "quoted-printable")
	htmlPart, err := altWriter.CreatePart(htmlHeader)
	if err != nil {
		return fmt.Errorf("create alternative html part: %w", err)
	}
	var htmlQP bytes.Buffer
	if err := writeQuotedPrintable(&htmlQP, htmlBody); err != nil {
		return err
	}
	if _, err := htmlPart.Write(htmlQP.Bytes()); err != nil {
		return err
	}

	return altWriter.Close()
}

func writeAttachmentPart(mixedWriter *multipart.Writer, att Attachment) error {
	mediaType := "application/octet-stream"
	params := map[string]string{}
	if strings.TrimSpace(att.ContentType) != "" {
		parsedType, parsedParams, err := mime.ParseMediaType(att.ContentType)
		if err == nil && parsedType != "" {
			mediaType = parsedType
			for k, v := range parsedParams {
				params[k] = v
			}
		}
	}
	filename := strings.TrimSpace(att.Filename)
	if filename != "" {
		params["name"] = filename
	}
	contentType := mime.FormatMediaType(mediaType, params)
	if contentType == "" {
		contentType = "application/octet-stream"
	}

	dispositionType := "attachment"
	if att.Inline {
		dispositionType = "inline"
	}
	dispositionParams := map[string]string{}
	if filename != "" {
		dispositionParams["filename"] = filename
	}
	contentDisposition := mime.FormatMediaType(dispositionType, dispositionParams)
	if contentDisposition == "" {
		contentDisposition = dispositionType
	}

	header := make(textproto.MIMEHeader)
	header.Set("Content-Type", contentType)
	header.Set("Content-Disposition", contentDisposition)
	header.Set("Content-Transfer-Encoding", "base64")
	if att.Inline && strings.TrimSpace(att.ContentID) != "" {
		cid := normalizeProviderMessageID(att.ContentID)
		if cid == "" {
			return fmt.Errorf("invalid attachment Content-ID")
		}
		header.Set("Content-ID", "<"+cid+">")
	}

	part, err := mixedWriter.CreatePart(header)
	if err != nil {
		return fmt.Errorf("create attachment part: %w", err)
	}
	encoded := base64.StdEncoding.EncodeToString(att.Content)
	for i := 0; i < len(encoded); i += mimeBase64LineLength {
		end := min(i+mimeBase64LineLength, len(encoded))
		if _, err := part.Write([]byte(encoded[i:end] + "\r\n")); err != nil {
			return err
		}
	}
	return nil
}

func writeQuotedPrintable(buf *bytes.Buffer, content string) error {
	writer := quotedprintable.NewWriter(buf)
	if _, err := writer.Write([]byte(content)); err != nil {
		return err
	}
	return writer.Close()
}

func generateMIMEBoundary(prefix string) (string, error) {
	var raw [12]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", fmt.Errorf("generate MIME boundary: %w", err)
	}
	return "zmail-" + prefix + "-" + hex.EncodeToString(raw[:]), nil
}

func hasCRLF(value string) bool {
	return strings.ContainsAny(value, "\r\n")
}

func isValidMIMEHeaderName(name string) bool {
	if name == "" {
		return false
	}
	for i := 0; i < len(name); i++ {
		c := name[i]
		// RFC 5322 field-name characters: printable US-ASCII except ':'.
		if c < 33 || c > 126 || c == ':' {
			return false
		}
	}
	return true
}
