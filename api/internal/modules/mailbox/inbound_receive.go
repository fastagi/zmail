package mailbox

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"

	"github.com/fastagi/zmail/api/internal/domain"
)

// ReceiveInbound verifies and stores one delivery from the mail edge. A repeated delivery of
// the same message to the same mailbox returns the stored message with created=false.
// CheckInboundDelivery refuses a delivery by what needs no body: inbound mail is off, the
// signature header is missing, malformed or stale, or the recipient header cannot be an address.
// A delivery through an organization's own connection is checked against that connection in
// ReceiveInbound; here it must only name one. Passing proves nothing about the sender.
func (s *service) CheckInboundDelivery(_ context.Context, delivery InboundDelivery) error {
	if delivery.ConnectionID == "" && s.settings.InboundSecret == "" {
		return ErrMailInboundDisabled
	}
	if _, _, ok := parseInboundSignature(delivery.Signature, s.now(), s.settings.InboundTolerance); !ok {
		return ErrMailInboundSignature
	}
	if !inboundRecipientPlausible(delivery.Recipient) {
		return ErrMailInboundSignature
	}
	return nil
}

func (s *service) ReceiveInbound(ctx context.Context, delivery InboundDelivery) (*domain.MailMessage, bool, error) {
	secret := s.settings.InboundSecret
	var conn *CloudflareConnection
	if delivery.ConnectionID != "" {
		var err error
		conn, err = s.connection(ctx, 0, delivery.ConnectionID)
		if err != nil || conn == nil {
			return nil, false, ErrMailInboundSignature
		}
		secret, err = s.encryptor.DecryptString(conn.SigningCipher)
		if err != nil {
			return nil, false, ErrMailInboundSignature
		}
	}
	if secret == "" {
		return nil, false, ErrMailInboundDisabled
	}
	if len(delivery.Raw) == 0 {
		return nil, false, ErrMailInboundUnparseable
	}
	if len(delivery.Raw) > MaxInboundBytes {
		return nil, false, ErrMailInboundTooLarge
	}
	recipient := strings.ToLower(strings.TrimSpace(delivery.Recipient))
	// Verify before any lookup, so an unsigned caller cannot probe which addresses exist.
	if !verifyInbound(secret, delivery.Signature, recipient, delivery.Raw, s.now(), s.settings.InboundTolerance) {
		return nil, false, ErrMailInboundSignature
	}

	mailbox, err := s.repo.FindMailboxByAddress(ctx, recipient)
	if err != nil {
		if errors.Is(err, ErrMailboxNotFound) {
			return nil, false, ErrMailRecipientNotFound
		}
		return nil, false, err
	}
	if s.domains != nil {
		_, name, _ := strings.Cut(recipient, "@")
		d, lookupErr := s.domains.FindDomainByName(ctx, name)
		if lookupErr != nil && !errors.Is(lookupErr, ErrMailDomainNotFound) {
			return nil, false, lookupErr
		}
		if conn != nil && (d == nil || d.CloudflareConnectionID == nil || *d.CloudflareConnectionID != conn.ID || !receives(d) || mailbox.OrganizationID != conn.OrganizationID || d.OrganizationID != conn.OrganizationID) {
			return nil, false, ErrMailInboundSignature
		}
		if conn == nil && d != nil && d.CloudflareConnectionID != nil {
			return nil, false, ErrMailInboundSignature
		}
	} else if conn != nil {
		return nil, false, ErrMailInboundSignature
	}
	parsed, err := parseMail(delivery.Raw)
	if err != nil {
		return nil, false, err
	}
	if parsed.FromAddress == "" {
		return nil, false, ErrMailInboundUnparseable
	}

	to := parsed.To
	if len(to) == 0 {
		to = []string{recipient}
	}
	message := &domain.MailMessage{
		MailboxID:   mailbox.ID,
		Direction:   domain.MailDirectionInbound,
		Status:      domain.MailStatusReceived,
		FromAddress: parsed.FromAddress,
		FromName:    parsed.FromName,
		To:          to,
		Cc:          parsed.Cc,
		Subject:     parsed.Subject,
		TextBody:    parsed.TextBody,
		HTMLBody:    sanitizeMailHTML(parsed.HTMLBody),
		MessageID:   parsed.MessageID,
		InReplyTo:   parsed.InReplyTo,
		References:  parsed.References,
		// Threading matches replies against the sender's Message-ID.
		RFCMessageID: parsed.MessageID,
		DedupeKey:    inboundDedupeKey(parsed.MessageID, delivery.Raw),
		Attachments:  parsed.Attachments,
		RawSource:    delivery.Raw,
	}
	created := false
	err = s.apply(ctx, func(tx context.Context) ([]MailNotification, error) {
		var createErr error
		if created, createErr = s.repo.CreateInboundMessage(tx, message); createErr != nil || !created {
			return nil, createErr
		}
		return s.afterInboundStored(tx, mailbox, message)
	})
	if err != nil {
		return nil, false, err
	}
	if created {
		s.publishMailReceived(ctx, mailbox, message)
	}
	return message, created, nil
}

// inboundDedupeKey identifies a message by its Message-ID, or by its content when the sender
// set none, so an edge retry never stores the same message twice.
func inboundDedupeKey(messageID string, raw []byte) string {
	var sum [sha256.Size]byte
	if messageID != "" {
		sum = sha256.Sum256([]byte("id:" + messageID))
	} else {
		sum = sha256.Sum256(raw)
	}
	return hex.EncodeToString(sum[:])
}
