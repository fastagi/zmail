package mailbox

import (
	"bytes"
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
)

type recordingSESClient struct {
	inputs []mailtransport.SESRawEmailInput
	nextID string
	err    error
}

func (c *recordingSESClient) SendRawEmail(_ context.Context, in mailtransport.SESRawEmailInput) (mailtransport.SESRawEmailOutput, error) {
	c.inputs = append(c.inputs, in)
	if c.err != nil {
		return mailtransport.SESRawEmailOutput{}, c.err
	}
	id := c.nextID
	if id == "" {
		id = "ses-msg-default"
	}
	return mailtransport.SESRawEmailOutput{MessageID: id}, nil
}

func TestPerOrgOutboundProviderPolicyAcrossMailboxTransactionalAndBroadcast(t *testing.T) {
	f := newTxFixture(t, func(s *Settings) {
		s.Provider = config.MailboxProviderCloudflare
		s.PublicURL = "https://app.example"
		s.InboundSecret = testInboundSecret
	})
	ctx := context.Background()
	lane := f.broadcastLane(t)

	sesClient := &recordingSESClient{nextID: "ses-id-1"}
	f.service.sesTransport = mailtransport.NewSESWithClient(sesClient, "zmail-events")

	setOrgPolicy := func(policy domain.OutboundProviderPolicy) {
		require.NoError(t, f.db.Exec(
			`UPDATE organizations SET outbound_provider_policy = ? WHERE id = 10`,
			string(policy),
		).Error)
	}

	t.Run("default cloudflare policy leaves existing behavior untouched and records cloudflare", func(t *testing.T) {
		f.transport.sent = nil
		f.transport.err = nil
		f.transport.result = mailtransport.Result{Provider: config.MailboxProviderCloudflare, MessageID: "cf-mb-1"}
		sesClient.inputs = nil

		sent, created, err := f.service.SendMessage(ctx, lane.viewer, lane.mailbox.ID, SendInput{
			To:      []string{"alice@example.com"},
			Subject: "CF Personal",
			Text:    "Hello via Cloudflare",
		})
		require.NoError(t, err)
		require.True(t, created)
		assert.Equal(t, domain.MailStatusSent, sent.Status)
		assert.Equal(t, config.MailboxProviderCloudflare, sent.OutboundProvider)
		assert.Len(t, f.transport.sent, 1)
		assert.Empty(t, sesClient.inputs)
	})

	t.Run("ses policy routes mailbox, direct transactional, and broadcast through SES and records ses", func(t *testing.T) {
		setOrgPolicy(domain.OutboundProviderPolicySES)
		f.transport.sent = nil
		f.transport.err = nil
		sesClient.inputs = nil
		sesClient.nextID = "ses-mb-1"

		// 1. Mailbox send
		sent, _, err := f.service.SendMessage(ctx, lane.viewer, lane.mailbox.ID, SendInput{
			To:      []string{"bob@example.com"},
			Subject: "SES Personal",
			Text:    "Hello via SES",
		})
		require.NoError(t, err)
		assert.Equal(t, domain.MailStatusSent, sent.Status)
		assert.Equal(t, config.MailboxProviderSES, sent.OutboundProvider)
		assert.Equal(t, "ses-mb-1", sent.MessageID)
		assert.Empty(t, f.transport.sent)
		require.Len(t, sesClient.inputs, 1)

		// Verify operator outbound-messages exposes outbound_provider
		dir := &fakePlatformDirectory{rows: []domain.PlatformOrganizationRow{{ID: 10, Name: "Acme"}}}
		metricsHandler := NewOperatorMetricsHandler(f.repo, dir)
		today := time.Date(f.clock.Year(), f.clock.Month(), f.clock.Day(), 0, 0, 0, 0, time.UTC)
		rows, total, err := metricsHandler.outbound(ctx, outboundFilter{Day: today, OrganizationID: 10}, 1, 20)
		require.NoError(t, err)
		require.GreaterOrEqual(t, total, int64(2))
		providers := map[uint]string{}
		for _, row := range rows {
			providers[row.ID] = row.OutboundProvider
		}
		assert.Equal(t, config.MailboxProviderSES, providers[sent.ID])

		// 2. Direct transactional (/v1/emails path)
		sesClient.nextID = "ses-tx-1"
		txMsg, _, err := f.service.SendDirectTransactional(ctx, liveActor(), TransactionalDirectSendInput{
			From:    "no-reply@mail.example",
			To:      "carol@example.com",
			Subject: "Direct via SES",
			Text:    "Transactional body",
		})
		require.NoError(t, err)
		require.NoError(t, f.service.DispatchTransactionalMessage(ctx, txMsg.ID))
		storedTx := f.row(t, txMsg.ID)
		assert.Equal(t, string(domain.TransactionalStatusSent), storedTx.Status)
		assert.Equal(t, config.MailboxProviderSES, storedTx.OutboundProvider)
		require.NotNil(t, storedTx.ProviderMessageID)
		assert.Equal(t, "ses-tx-1", *storedTx.ProviderMessageID)

		// 3. Broadcast send
		sesClient.nextID = "ses-bc-1"
		f.contactIn(t, lane, "bc-reader@example.com")
		recipients := f.runBroadcast(t, lane)
		require.Len(t, recipients, 1)
		assert.Equal(t, domain.MailRecipientSent, recipients[0].Status)
		var bcProvider string
		require.NoError(t, f.db.Raw(`SELECT outbound_provider FROM mail_messages WHERE id = ?`, recipients[0].MessageID).Scan(&bcProvider).Error)
		assert.Equal(t, config.MailboxProviderSES, bcProvider)
		assert.Empty(t, f.transport.sent)
	})

	t.Run("cloudflare_then_ses fails over on 429 and 503, never on 400 content rejection", func(t *testing.T) {
		setOrgPolicy(domain.OutboundProviderPolicyCloudflareThenSES)

		// 429 triggers failover to SES
		f.transport.sent = nil
		f.transport.err = &mailtransport.Error{Code: "provider.http_429", Responded: true, StatusCode: http.StatusTooManyRequests, RateLimited: true}
		sesClient.inputs = nil
		sesClient.nextID = "ses-failover-429"
		sent, _, err := f.service.SendMessage(ctx, lane.viewer, lane.mailbox.ID, SendInput{
			To: []string{"dave@example.com"}, Subject: "Failover 429", Text: "body",
		})
		require.NoError(t, err)
		assert.Equal(t, domain.MailStatusSent, sent.Status)
		assert.Equal(t, config.MailboxProviderSES, sent.OutboundProvider)
		assert.Len(t, f.transport.sent, 1)
		assert.Len(t, sesClient.inputs, 1)

		// 503 triggers failover to SES
		f.transport.sent = nil
		f.transport.err = &mailtransport.Error{Code: "provider.http_503", Responded: true, StatusCode: http.StatusServiceUnavailable}
		sesClient.inputs = nil
		sesClient.nextID = "ses-failover-503"
		sent503, _, err := f.service.SendMessage(ctx, lane.viewer, lane.mailbox.ID, SendInput{
			To: []string{"erin@example.com"}, Subject: "Failover 503", Text: "body",
		})
		require.NoError(t, err)
		assert.Equal(t, domain.MailStatusSent, sent503.Status)
		assert.Equal(t, config.MailboxProviderSES, sent503.OutboundProvider)
		assert.Len(t, f.transport.sent, 1)
		assert.Len(t, sesClient.inputs, 1)

		// 400 content rejection NEVER fails over to SES
		f.transport.sent = nil
		f.transport.err = &mailtransport.Error{Code: "provider.http_400", Permanent: true, Responded: true, StatusCode: http.StatusBadRequest}
		sesClient.inputs = nil
		failed, _, sendErr := f.service.SendMessage(ctx, lane.viewer, lane.mailbox.ID, SendInput{
			To: []string{"frank@example.com"}, Subject: "Bad content", Text: "body",
		})
		require.ErrorIs(t, sendErr, ErrMailDeliveryFailed)
		assert.Equal(t, domain.MailStatusFailed, failed.Status)
		assert.Len(t, f.transport.sent, 1)
		assert.Empty(t, sesClient.inputs, "SES must never be called on 4xx content rejection")
	})
}

func TestSESSNSWebhookPostgresSuppressionAndDeliveryIngestion(t *testing.T) {
	f := newTxHandlerFixture(t, func(s *Settings) {
		s.InboundSecret = testInboundSecret
		s.InboundTolerance = 5 * time.Minute
		s.PublicURL = "https://app.example"
	})

	key, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "sns.us-east-1.amazonaws.com"},
		NotBefore:    f.clock.Add(-time.Hour),
		NotAfter:     f.clock.Add(24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	require.NoError(t, err)
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})

	confirmCalls := 0
	snsServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/cert.pem":
			_, _ = w.Write(certPEM)
		case "/confirm":
			confirmCalls++
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer snsServer.Close()

	const topicARN = "arn:aws:sns:us-east-1:123456789012:zmail-ses-events"
	allowTest := func(parsed *url.URL, requirePEM bool) bool {
		if parsed == nil || parsed.Host != strings.TrimPrefix(snsServer.URL, "http://") {
			return false
		}
		if requirePEM {
			return strings.HasSuffix(parsed.Path, ".pem")
		}
		return true
	}
	f.service.snsVerifier = mailtransport.NewSNSVerifierWithClient(
		topicARN,
		snsServer.Client(),
		allowTest,
		func() time.Time { return f.clock },
	)

	signSNS := func(msg map[string]string) []byte {
		var canonical strings.Builder
		write := func(k string) {
			if v := msg[k]; v != "" || (k == "Message" && msg["Type"] == "Notification") {
				canonical.WriteString(k + "\n" + v + "\n")
			}
		}
		if msg["Type"] == "Notification" {
			write("Message")
			write("MessageId")
			if msg["Subject"] != "" {
				write("Subject")
			}
			write("Timestamp")
			write("TopicArn")
			write("Type")
		} else {
			write("Message")
			write("MessageId")
			write("SubscribeURL")
			write("Timestamp")
			write("Token")
			write("TopicArn")
			write("Type")
		}
		digest := sha256.Sum256([]byte(canonical.String()))
		sig, signErr := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, digest[:])
		require.NoError(t, signErr)
		msg["Signature"] = base64.StdEncoding.EncodeToString(sig)
		raw, marshalErr := json.Marshal(msg)
		require.NoError(t, marshalErr)
		return raw
	}

	postSNS := func(raw []byte) (*httptest.ResponseRecorder, map[string]any) {
		req := httptest.NewRequest(http.MethodPost, "/v1/mail-delivery-events/ses", bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		f.engine.ServeHTTP(rec, req)
		body := map[string]any{}
		_ = json.Unmarshal(rec.Body.Bytes(), &body)
		return rec, body
	}

	// 1. Reject unsigned message
	unsignedRaw, _ := json.Marshal(map[string]string{
		"Type":             "Notification",
		"MessageId":        "sns-unsigned",
		"TopicArn":         topicARN,
		"Message":          `{}`,
		"Timestamp":        f.clock.Format(time.RFC3339),
		"SignatureVersion": "2",
		"SigningCertURL":   snsServer.URL + "/cert.pem",
	})
	rec, body := postSNS(unsignedRaw)
	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Equal(t, domain.CodeMailInboundSignature, body["error_code"])

	// 2. Reject wrong TopicArn
	wrongTopicRaw := signSNS(map[string]string{
		"Type":             "Notification",
		"MessageId":        "sns-wrong-topic",
		"TopicArn":         "arn:aws:sns:us-east-1:999999999999:evil-topic",
		"Message":          `{}`,
		"Timestamp":        f.clock.Format(time.RFC3339),
		"SignatureVersion": "2",
		"SigningCertURL":   snsServer.URL + "/cert.pem",
	})
	rec, body = postSNS(wrongTopicRaw)
	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.Equal(t, domain.CodeMailInboundSignature, body["error_code"])

	// 3. Verify and confirm SubscriptionConfirmation
	subRaw := signSNS(map[string]string{
		"Type":             "SubscriptionConfirmation",
		"MessageId":        "sns-sub-confirm",
		"TopicArn":         topicARN,
		"Token":            "confirm-token-1",
		"Message":          "Confirm your subscription",
		"SubscribeURL":     snsServer.URL + "/confirm?Token=confirm-token-1",
		"Timestamp":        f.clock.Format(time.RFC3339),
		"SignatureVersion": "2",
		"SigningCertURL":   snsServer.URL + "/cert.pem",
	})
	rec, body = postSNS(subRaw)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	data, _ := body["data"].(map[string]any)
	assert.Equal(t, true, data["confirmed"])
	assert.Equal(t, "SubscriptionConfirmation", data["type"])
	assert.Equal(t, 1, confirmCalls)

	// 4. Delivery updates transactional message last_event -> delivered
	deliveredMsg := f.sendLive(t, "ses-del-1", "delivered@example.com", "ses-provider-del-1")
	delNotif := signSNS(map[string]string{
		"Type":             "Notification",
		"MessageId":        "sns-del-1",
		"TopicArn":         topicARN,
		"Timestamp":        f.clock.Format(time.RFC3339),
		"SignatureVersion": "2",
		"SigningCertURL":   snsServer.URL + "/cert.pem",
		"Message":          `{"eventType":"Delivery","mail":{"messageId":"ses-provider-del-1"},"delivery":{"recipients":["delivered@example.com"],"timestamp":"` + f.clock.Format(time.RFC3339) + `"}}`,
	})
	rec, body = postSNS(delNotif)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	data, _ = body["data"].(map[string]any)
	assert.Equal(t, float64(1), data["recorded"])
	assert.Equal(t, "Delivery", data["event_type"])
	storedDel := f.row(t, deliveredMsg.ID)
	require.NotNil(t, storedDel.LastEvent)
	assert.Equal(t, string(domain.MailEventDelivered), *storedDel.LastEvent)

	// 5. Permanent Bounce ingests into PostgreSQL mail_suppressions and blocks future sends
	bouncedMsg := f.sendLive(t, "ses-bounce-1", "bounced@example.com", "ses-provider-bounce-1")
	bounceNotif := signSNS(map[string]string{
		"Type":             "Notification",
		"MessageId":        "sns-bounce-1",
		"TopicArn":         topicARN,
		"Timestamp":        f.clock.Format(time.RFC3339),
		"SignatureVersion": "2",
		"SigningCertURL":   snsServer.URL + "/cert.pem",
		"Message":          `{"eventType":"Bounce","mail":{"messageId":"ses-provider-bounce-1"},"bounce":{"bounceType":"Permanent","bounceSubType":"General","feedbackId":"fb-bounce-1","timestamp":"` + f.clock.Format(time.RFC3339) + `","bouncedRecipients":[{"emailAddress":"Bounced@Example.com","status":"5.1.1"}]}}`,
	})
	rec, body = postSNS(bounceNotif)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	data, _ = body["data"].(map[string]any)
	assert.Equal(t, float64(1), data["recorded"])
	storedBounce := f.row(t, bouncedMsg.ID)
	require.NotNil(t, storedBounce.LastEvent)
	assert.Equal(t, string(domain.MailEventBounced), *storedBounce.LastEvent)

	// Duplicate delivery of the exact same bounce SNS notification is idempotent
	rec, body = postSNS(bounceNotif)
	require.Equal(t, http.StatusOK, rec.Code)
	data, _ = body["data"].(map[string]any)
	assert.Equal(t, float64(0), data["recorded"])
	assert.Equal(t, float64(1), data["duplicates"])

	// 6. Complaint ingests into PostgreSQL mail_suppressions
	complainedMsg := f.sendLive(t, "ses-comp-1", "complained@example.com", "ses-provider-comp-1")
	complaintNotif := signSNS(map[string]string{
		"Type":             "Notification",
		"MessageId":        "sns-comp-1",
		"TopicArn":         topicARN,
		"Timestamp":        f.clock.Format(time.RFC3339),
		"SignatureVersion": "2",
		"SigningCertURL":   snsServer.URL + "/cert.pem",
		"Message":          `{"notificationType":"Complaint","mail":{"messageId":"ses-provider-comp-1"},"complaint":{"complaintFeedbackType":"abuse","feedbackId":"fb-comp-1","timestamp":"` + f.clock.Format(time.RFC3339) + `","complainedRecipients":[{"emailAddress":"complained@example.com"}]}}`,
	})
	rec, _ = postSNS(complaintNotif)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	storedComp := f.row(t, complainedMsg.ID)
	require.NotNil(t, storedComp.LastEvent)
	assert.Equal(t, string(domain.MailEventComplained), *storedComp.LastEvent)

	// 7. Transient bounce records deferred and does NOT suppress
	transientMsg := f.sendLive(t, "ses-trans-1", "soft@example.com", "ses-provider-soft-1")
	transientNotif := signSNS(map[string]string{
		"Type":             "Notification",
		"MessageId":        "sns-soft-1",
		"TopicArn":         topicARN,
		"Timestamp":        f.clock.Format(time.RFC3339),
		"SignatureVersion": "2",
		"SigningCertURL":   snsServer.URL + "/cert.pem",
		"Message":          `{"eventType":"Bounce","mail":{"messageId":"ses-provider-soft-1"},"bounce":{"bounceType":"Transient","bounceSubType":"MailboxFull","feedbackId":"fb-soft-1","timestamp":"` + f.clock.Format(time.RFC3339) + `","bouncedRecipients":[{"emailAddress":"soft@example.com","status":"4.2.2"}]}}`,
	})
	rec, _ = postSNS(transientNotif)
	require.Equal(t, http.StatusOK, rec.Code)
	storedSoft := f.row(t, transientMsg.ID)
	require.NotNil(t, storedSoft.LastEvent)
	assert.Equal(t, string(domain.MailEventDeferred), *storedSoft.LastEvent)

	// Verify PostgreSQL mail_suppressions has exactly the permanent bounce + complaint
	suppressions := f.suppressions(t)
	assert.Equal(t, []suppressionRow{
		{Email: "bounced@example.com", Reason: "bounced", Source: "transactional"},
		{Email: "complained@example.com", Reason: "complained", Source: "transactional"},
	}, suppressions)

	// 8. AmazonSnsSubscriptionSucceeded notification (sent with text/plain by AWS SNS) returns 200 no-op
	subSucceededNotif := signSNS(map[string]string{
		"Type":             "Notification",
		"MessageId":        "sns-sub-ok",
		"TopicArn":         topicARN,
		"Timestamp":        f.clock.Format(time.RFC3339),
		"SignatureVersion": "2",
		"SigningCertURL":   snsServer.URL + "/cert.pem",
		"Message":          `{"notificationType":"AmazonSnsSubscriptionSucceeded","message":"You have successfully subscribed your Amazon SNS topic"}`,
	})
	reqText := httptest.NewRequest(http.MethodPost, "/v1/mail-delivery-events/ses", bytes.NewReader(subSucceededNotif))
	reqText.Header.Set("Content-Type", "text/plain; charset=UTF-8")
	recText := httptest.NewRecorder()
	f.engine.ServeHTTP(recText, reqText)
	require.Equal(t, http.StatusOK, recText.Code, recText.Body.String())

	// 9. Mailbox Delivery updates mail_messages.last_event -> delivered, and Broadcast Bounce suppresses contact + mail_suppressions
	lane := f.broadcastLane(t)
	f.contactIn(t, lane, "bc-bounce@example.com")
	f.transport.result = mailtransport.Result{Provider: config.MailboxProviderSES, MessageID: "ses-bc-msg-1"}
	bcRecipients := f.runBroadcast(t, lane)
	require.Len(t, bcRecipients, 1)

	bcBounceNotif := signSNS(map[string]string{
		"Type":             "Notification",
		"MessageId":        "sns-bc-bounce",
		"TopicArn":         topicARN,
		"Timestamp":        f.clock.Format(time.RFC3339),
		"SignatureVersion": "2",
		"SigningCertURL":   snsServer.URL + "/cert.pem",
		"Message":          `{"eventType":"Bounce","mail":{"messageId":"ses-bc-msg-1"},"bounce":{"bounceType":"Permanent","bounceSubType":"General","feedbackId":"fb-bc-1","timestamp":"` + f.clock.Format(time.RFC3339) + `","bouncedRecipients":[{"emailAddress":"bc-bounce@example.com","status":"5.1.1"}]}}`,
	})
	rec, _ = postSNS(bcBounceNotif)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var contactStatus string
	require.NoError(t, f.db.Raw(`SELECT status FROM mail_contacts WHERE organization_id = 10 AND email = 'bc-bounce@example.com'`).Scan(&contactStatus).Error)
	assert.Equal(t, string(domain.MailContactSuppressed), contactStatus)

	f.transport.result = mailtransport.Result{Provider: config.MailboxProviderSES, MessageID: "ses-mb-del-1"}
	personalSent, _, err := f.service.SendMessage(context.Background(), lane.viewer, lane.mailbox.ID, SendInput{
		To: []string{"mb-ok@example.com"}, Subject: "Mailbox Delivery", Text: "hi",
	})
	require.NoError(t, err)
	mbDelNotif := signSNS(map[string]string{
		"Type":             "Notification",
		"MessageId":        "sns-mb-del",
		"TopicArn":         topicARN,
		"Timestamp":        f.clock.Format(time.RFC3339),
		"SignatureVersion": "2",
		"SigningCertURL":   snsServer.URL + "/cert.pem",
		"Message":          `{"eventType":"Delivery","mail":{"messageId":"ses-mb-del-1"},"delivery":{"recipients":["mb-ok@example.com"],"timestamp":"` + f.clock.Format(time.RFC3339) + `"}}`,
	})
	rec, _ = postSNS(mbDelNotif)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var mbLastEvent string
	require.NoError(t, f.db.Raw(`SELECT last_event FROM mail_messages WHERE id = ?`, personalSent.ID).Scan(&mbLastEvent).Error)
	assert.Equal(t, string(domain.MailEventDelivered), mbLastEvent)

	// 9b. A bounce that overtakes the record of its send is refused so SNS retries it, and the
	// retry is recorded once the message id is stored.
	early := func(id, sentAt string) []byte {
		return signSNS(map[string]string{
			"Type":             "Notification",
			"MessageId":        "sns-" + id,
			"TopicArn":         topicARN,
			"Timestamp":        f.clock.Format(time.RFC3339),
			"SignatureVersion": "2",
			"SigningCertURL":   snsServer.URL + "/cert.pem",
			"Message":          `{"eventType":"Bounce","mail":{"messageId":"` + id + `","timestamp":"` + sentAt + `"},"bounce":{"bounceType":"Permanent","bounceSubType":"General","feedbackId":"fb-` + id + `","timestamp":"` + f.clock.Format(time.RFC3339) + `","bouncedRecipients":[{"emailAddress":"early@example.com","status":"5.1.1"}]}}`,
		})
	}
	earlyBounce := early("ses-provider-early", f.clock.Format(time.RFC3339))
	rec, body = postSNS(earlyBounce)
	assert.Equal(t, http.StatusServiceUnavailable, rec.Code, rec.Body.String())
	assert.Equal(t, domain.CodeServiceUnavailable, body["error_code"])
	f.sendLive(t, "ses-early-1", "early@example.com", "ses-provider-early")
	rec, body = postSNS(earlyBounce)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	data, _ = body["data"].(map[string]any)
	assert.Equal(t, float64(1), data["recorded"])

	// An event about mail sent long ago that matches nothing is acknowledged, not retried.
	rec, body = postSNS(early("ses-provider-unknown", f.clock.Add(-sesUnmatchedRetryWindow-time.Minute).Format(time.RFC3339)))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	data, _ = body["data"].(map[string]any)
	assert.Equal(t, float64(1), data["unmatched"])

	// 10. Oversized payload (> 256 KiB) returns 413 MAILBOX.INBOUND_TOO_LARGE
	oversized := bytes.Repeat([]byte("a"), MaxSESDeliveryEventBytes+1)
	rec, body = postSNS(oversized)
	assert.Equal(t, http.StatusRequestEntityTooLarge, rec.Code)
	assert.Equal(t, domain.CodeMailInboundTooLarge, body["error_code"])

	// 11. Disabled SNS verifier returns 503 MAILBOX.INBOUND_DISABLED
	f.service.snsVerifier = nil
	rec, body = postSNS(delNotif)
	assert.Equal(t, http.StatusServiceUnavailable, rec.Code)
	assert.Equal(t, domain.CodeMailInboundDisabled, body["error_code"])
}

type failingPolicyRepo struct {
	domain.MailboxRepository
	policyErr error
}

func (r *failingPolicyRepo) OrganizationSendPolicy(context.Context, uint) (domain.OrganizationSendPolicy, error) {
	return domain.OrganizationSendPolicy{}, r.policyErr
}

func TestSendWithConnectionOutboundProviderPolicy(t *testing.T) {
	t.Run("OrganizationSendPolicy DB error fails closed without calling Cloudflare or SES", func(t *testing.T) {
		cf := &fakeTransport{result: mailtransport.Result{Provider: config.MailboxProviderCloudflare, MessageID: "cf-1"}}
		sesClient := &recordingSESClient{nextID: "ses-1"}
		svc := &service{
			repo:         &failingPolicyRepo{policyErr: domain.ErrServiceUnavailable},
			transport:    cf,
			sesTransport: mailtransport.NewSESWithClient(sesClient, ""),
			settings:     Settings{Provider: config.MailboxProviderCloudflare},
		}
		_, err := svc.sendWithConnection(context.Background(), 10, mailtransport.Message{
			FromAddress: "team@mail.example", To: []string{"user@example.com"}, Subject: "s", TextBody: "b",
		})
		require.ErrorIs(t, err, domain.ErrServiceUnavailable)
		assert.Empty(t, cf.sent, "Cloudflare must not be called when org policy lookup fails")
		assert.Empty(t, sesClient.inputs, "SES must not be called when org policy lookup fails")
	})

	t.Run("MAILBOX_PROVIDER=ses accepts an explicit organization SES policy", func(t *testing.T) {
		sesClient := &recordingSESClient{nextID: "ses-1"}
		transport := mailtransport.NewSESWithClient(sesClient, "")
		repo := newFakeRepository()
		repo.sendPolicies = map[uint]domain.OrganizationSendPolicy{
			10: {OutboundProviderPolicy: domain.OutboundProviderPolicySES},
		}
		svc := &service{
			repo:         repo,
			transport:    transport,
			sesTransport: transport,
			settings:     Settings{Provider: config.MailboxProviderSES},
		}
		result, err := svc.sendWithConnection(context.Background(), 10, mailtransport.Message{
			FromAddress: "team@mail.example", To: []string{"user@example.com"}, Subject: "s", TextBody: "b",
		})
		require.NoError(t, err)
		assert.Equal(t, config.MailboxProviderSES, result.Provider)
		assert.Equal(t, "ses-1", result.MessageID)
		assert.Len(t, sesClient.inputs, 1)
	})

	t.Run("MAILBOX_PROVIDER=ses with cloudflare_then_ses never calls SES twice on 429", func(t *testing.T) {
		primaryClient := &recordingSESClient{
			err: &mailtransport.Error{Code: "ses.too_many_requests_exception", Responded: true, StatusCode: http.StatusTooManyRequests, RateLimited: true},
		}
		secondaryClient := &recordingSESClient{nextID: "ses-dup"}
		repo := newFakeRepository()
		repo.sendPolicies = map[uint]domain.OrganizationSendPolicy{
			10: {OutboundProviderPolicy: domain.OutboundProviderPolicyCloudflareThenSES},
		}
		svc := &service{
			repo:         repo,
			transport:    mailtransport.NewSESWithClient(primaryClient, ""),
			sesTransport: mailtransport.NewSESWithClient(secondaryClient, ""),
			settings:     Settings{Provider: config.MailboxProviderSES},
		}
		_, err := svc.sendWithConnection(context.Background(), 10, mailtransport.Message{
			FromAddress: "team@mail.example", To: []string{"user@example.com"}, Subject: "s", TextBody: "b",
		})
		require.Error(t, err)
		assert.Len(t, primaryClient.inputs, 1)
		assert.Empty(t, secondaryClient.inputs, "SES must not synchronously fail over to SES a second time")
	})
}

func TestSendWithConnectionRotatesProvidersAndFallsBackOnce(t *testing.T) {
	ctx := context.Background()
	const org = 10
	message := mailtransport.Message{
		FromAddress: "team@mail.example", To: []string{"user@example.com"}, Subject: "s", TextBody: "b",
	}
	repo := newFakeRepository()
	repo.sendPolicies = map[uint]domain.OrganizationSendPolicy{
		org: {OutboundProviderPolicy: domain.OutboundProviderPolicyRoundRobin},
	}
	cloudflare := &fakeTransport{result: mailtransport.Result{Provider: config.MailboxProviderCloudflare}}
	sesClient := &recordingSESClient{}
	ses := mailtransport.NewSESWithClient(sesClient, "")
	svc := &service{
		repo:                repo,
		transport:           ses,
		cloudflareTransport: cloudflare,
		sesTransport:        ses,
		settings:            Settings{Provider: config.MailboxProviderSES},
	}

	for _, provider := range []string{config.MailboxProviderCloudflare, config.MailboxProviderSES} {
		result, err := svc.sendWithConnection(ctx, org, message)
		require.NoError(t, err)
		assert.Equal(t, provider, result.Provider)
	}
	assert.Len(t, cloudflare.sent, 1)
	assert.Len(t, sesClient.inputs, 1)

	cloudflare.err = &mailtransport.Error{Code: "provider.http_401", Responded: true, StatusCode: http.StatusUnauthorized}
	result, err := svc.sendWithConnection(ctx, org, message)
	require.NoError(t, err)
	assert.Equal(t, config.MailboxProviderSES, result.Provider)
	assert.Len(t, cloudflare.sent, 2)
	assert.Len(t, sesClient.inputs, 2)

	cloudflare.err = nil
	sesClient.err = &mailtransport.Error{Code: "provider.http_503", Responded: true, StatusCode: http.StatusServiceUnavailable}
	result, err = svc.sendWithConnection(ctx, org, message)
	require.NoError(t, err)
	assert.Equal(t, config.MailboxProviderCloudflare, result.Provider)
	assert.Len(t, cloudflare.sent, 3)
	assert.Len(t, sesClient.inputs, 3)

	cloudflare.err = &mailtransport.Error{Code: "transport.network", Responded: false}
	_, err = svc.sendWithConnection(ctx, org, message)
	require.ErrorIs(t, err, cloudflare.err)
	assert.Len(t, cloudflare.sent, 4)
	assert.Len(t, sesClient.inputs, 3)

	sesClient.err = &mailtransport.Error{Code: "ses.message_rejected", Permanent: true, Responded: true, StatusCode: http.StatusBadRequest}
	_, err = svc.sendWithConnection(ctx, org, message)
	require.ErrorIs(t, err, sesClient.err)
	assert.Len(t, cloudflare.sent, 4)
	assert.Len(t, sesClient.inputs, 4)

	cloudflare.err = &mailtransport.Error{Code: "provider.http_503", Responded: true, StatusCode: http.StatusServiceUnavailable}
	_, err = svc.sendWithConnection(ctx, org, message)
	require.ErrorIs(t, err, sesClient.err)
	assert.Len(t, cloudflare.sent, 5)
	assert.Len(t, sesClient.inputs, 5)

	svc.cloudflareTransport = nil
	sesClient.err = nil
	result, err = svc.sendWithConnection(ctx, org, message)
	require.NoError(t, err)
	assert.Equal(t, config.MailboxProviderSES, result.Provider)
	assert.Len(t, sesClient.inputs, 6)
	assert.True(t, repo.nextProviderSES[org], "a send with only one provider does not advance the rotation")
}

func TestFailTransactionalRecordsOutboundProviderOnSyncBounce(t *testing.T) {
	f := newTxFixture(t, func(s *Settings) {
		s.Provider = config.MailboxProviderCloudflare
	})
	f.transport.result = mailtransport.Result{
		Provider:  config.MailboxProviderCloudflare,
		MessageID: "cf-sync-bounce-1",
		Bounced:   []string{"hardbounce@example.com"},
	}
	f.transport.err = &mailtransport.Error{
		Code:       "transport.permanent_bounce",
		Permanent:  true,
		Responded:  true,
		StatusCode: http.StatusOK,
	}
	msg, _ := f.send(t, liveActor(), codeInput("sync-bounce-provider", "hardbounce@example.com", "123456"))
	stored := f.row(t, msg.ID)
	assert.Equal(t, string(domain.TransactionalStatusFailed), stored.Status)
	require.NotNil(t, stored.ProviderMessageID)
	assert.Equal(t, "cf-sync-bounce-1", *stored.ProviderMessageID)
	assert.Equal(t, config.MailboxProviderCloudflare, stored.OutboundProvider)
}
