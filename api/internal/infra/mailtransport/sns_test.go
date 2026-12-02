package mailtransport

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

type snsTestCert struct {
	key    *rsa.PrivateKey
	pemRaw []byte
}

func generateSNSTestCert(t *testing.T, notBefore, notAfter time.Time) snsTestCert {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate rsa key: %v", err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "sns.us-east-1.amazonaws.com"},
		NotBefore:    notBefore,
		NotAfter:     notAfter,
		KeyUsage:     x509.KeyUsageDigitalSignature,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatalf("create test cert: %v", err)
	}
	return snsTestCert{
		key:    key,
		pemRaw: pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}),
	}
}

func signSNSMessage(t *testing.T, key *rsa.PrivateKey, msg *SNSMessage) []byte {
	t.Helper()
	canonical, err := snsCanonicalString(msg)
	if err != nil {
		t.Fatalf("snsCanonicalString: %v", err)
	}
	var sig []byte
	switch msg.SignatureVersion {
	case "1":
		digest := sha1.Sum([]byte(canonical))
		sig, err = rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA1, digest[:])
	case "2":
		digest := sha256.Sum256([]byte(canonical))
		sig, err = rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, digest[:])
	default:
		t.Fatalf("unsupported signature version %q", msg.SignatureVersion)
	}
	if err != nil {
		t.Fatalf("sign SNS message: %v", err)
	}
	msg.Signature = base64.StdEncoding.EncodeToString(sig)
	raw, err := json.Marshal(msg)
	if err != nil {
		t.Fatalf("marshal SNS message: %v", err)
	}
	return raw
}

func TestSNSVerifierSignatureAndSubscriptionConfirmation(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	validCert := generateSNSTestCert(t, now.Add(-time.Hour), now.Add(24*time.Hour))
	expiredCert := generateSNSTestCert(t, now.Add(-48*time.Hour), now.Add(-time.Hour))

	var confirmedCalls int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/valid.pem":
			_, _ = w.Write(validCert.pemRaw)
		case "/expired.pem":
			_, _ = w.Write(expiredCert.pemRaw)
		case "/redirect.pem":
			http.Redirect(w, r, "/valid.pem", http.StatusFound)
		case "/confirm":
			confirmedCalls++
			w.WriteHeader(http.StatusOK)
		case "/redirect-confirm":
			http.Redirect(w, r, "/confirm", http.StatusFound)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	topicARN := "arn:aws:sns:us-east-1:123456789012:zmail-ses-events"
	allowTestServer := func(parsed *url.URL, requirePEM bool) bool {
		if parsed == nil || parsed.Host != strings.TrimPrefix(server.URL, "http://") {
			return false
		}
		if requirePEM {
			return strings.HasSuffix(parsed.Path, ".pem")
		}
		return true
	}
	verifier := NewSNSVerifierWithClient(topicARN, server.Client(), allowTestServer, func() time.Time { return now })

	t.Run("accepts valid SHA256 (v2) Notification with Subject", func(t *testing.T) {
		msg := &SNSMessage{
			Type:             "Notification",
			MessageID:        "sns-msg-1",
			TopicARN:         topicARN,
			Subject:          "Amazon SES Email Event Notification",
			Message:          `{"eventType":"Delivery","mail":{"messageId":"ses-1"},"delivery":{"recipients":["alice@example.com"],"timestamp":"2026-12-02T12:00:00Z"}}`,
			Timestamp:        "2026-12-02T12:00:00.000Z",
			SignatureVersion: "2",
			SigningCertURL:   server.URL + "/valid.pem",
		}
		raw := signSNSMessage(t, validCert.key, msg)
		verified, err := verifier.Verify(context.Background(), raw)
		if err != nil {
			t.Fatalf("Verify failed: %v", err)
		}
		if verified.MessageID != "sns-msg-1" {
			t.Fatalf("MessageID = %q; want sns-msg-1", verified.MessageID)
		}
	})

	t.Run("accepts valid SHA1 (v1) Notification without Subject", func(t *testing.T) {
		msg := &SNSMessage{
			Type:             "Notification",
			MessageID:        "sns-msg-2",
			TopicARN:         topicARN,
			Message:          `{"notificationType":"Bounce","mail":{"messageId":"ses-2"},"bounce":{"bounceType":"Permanent","bouncedRecipients":[{"emailAddress":"bad@example.com"}]}}`,
			Timestamp:        "2026-12-02T12:00:00.000Z",
			SignatureVersion: "1",
			SigningCertURL:   server.URL + "/valid.pem",
		}
		raw := signSNSMessage(t, validCert.key, msg)
		if _, err := verifier.Verify(context.Background(), raw); err != nil {
			t.Fatalf("Verify v1 failed: %v", err)
		}
	})

	t.Run("verifies and confirms SubscriptionConfirmation", func(t *testing.T) {
		msg := &SNSMessage{
			Type:             "SubscriptionConfirmation",
			MessageID:        "sns-sub-1",
			TopicARN:         topicARN,
			Token:            "tok-123",
			Message:          "You have chosen to subscribe to the topic.",
			SubscribeURL:     server.URL + "/confirm?Token=tok-123",
			Timestamp:        "2026-12-02T12:00:00.000Z",
			SignatureVersion: "2",
			SigningCertURL:   server.URL + "/valid.pem",
		}
		raw := signSNSMessage(t, validCert.key, msg)
		verified, err := verifier.Verify(context.Background(), raw)
		if err != nil {
			t.Fatalf("Verify SubscriptionConfirmation failed: %v", err)
		}
		if err := verifier.ConfirmSubscription(context.Background(), verified); err != nil {
			t.Fatalf("ConfirmSubscription failed: %v", err)
		}
		if confirmedCalls != 1 {
			t.Fatalf("confirmedCalls = %d; want 1", confirmedCalls)
		}
	})

	t.Run("rejects unsigned message", func(t *testing.T) {
		raw, _ := json.Marshal(&SNSMessage{
			Type:             "Notification",
			MessageID:        "sns-unsigned",
			TopicARN:         topicARN,
			Message:          "{}",
			Timestamp:        "2026-12-02T12:00:00.000Z",
			SignatureVersion: "2",
			SigningCertURL:   server.URL + "/valid.pem",
		})
		if _, err := verifier.Verify(context.Background(), raw); !errors.Is(err, ErrSNSInvalidSignature) {
			t.Fatalf("err = %v; want ErrSNSInvalidSignature", err)
		}
	})

	t.Run("rejects tampered message body", func(t *testing.T) {
		msg := &SNSMessage{
			Type:             "Notification",
			MessageID:        "sns-tamper",
			TopicARN:         topicARN,
			Message:          `{"eventType":"Delivery"}`,
			Timestamp:        "2026-12-02T12:00:00.000Z",
			SignatureVersion: "2",
			SigningCertURL:   server.URL + "/valid.pem",
		}
		signSNSMessage(t, validCert.key, msg)
		msg.Message = `{"eventType":"Bounce"}`
		raw, _ := json.Marshal(msg)
		if _, err := verifier.Verify(context.Background(), raw); !errors.Is(err, ErrSNSInvalidSignature) {
			t.Fatalf("err = %v; want ErrSNSInvalidSignature", err)
		}
	})

	t.Run("rejects wrong TopicArn", func(t *testing.T) {
		msg := &SNSMessage{
			Type:             "Notification",
			MessageID:        "sns-wrong-topic",
			TopicARN:         "arn:aws:sns:us-east-1:999999999999:other-topic",
			Message:          `{"eventType":"Delivery"}`,
			Timestamp:        "2026-12-02T12:00:00.000Z",
			SignatureVersion: "2",
			SigningCertURL:   server.URL + "/valid.pem",
		}
		raw := signSNSMessage(t, validCert.key, msg)
		if _, err := verifier.Verify(context.Background(), raw); !errors.Is(err, ErrSNSTopicMismatch) {
			t.Fatalf("err = %v; want ErrSNSTopicMismatch", err)
		}
	})

	t.Run("rejects expired signing certificate", func(t *testing.T) {
		msg := &SNSMessage{
			Type:             "Notification",
			MessageID:        "sns-expired",
			TopicARN:         topicARN,
			Message:          `{"eventType":"Delivery"}`,
			Timestamp:        "2026-12-02T12:00:00.000Z",
			SignatureVersion: "2",
			SigningCertURL:   server.URL + "/expired.pem",
		}
		raw := signSNSMessage(t, expiredCert.key, msg)
		if _, err := verifier.Verify(context.Background(), raw); !errors.Is(err, ErrSNSInvalidSignature) {
			t.Fatalf("err = %v; want ErrSNSInvalidSignature", err)
		}
	})

	t.Run("rejects untrusted SigningCertURL host", func(t *testing.T) {
		prodVerifier := NewSNSVerifier(topicARN)
		msg := &SNSMessage{
			Type:             "Notification",
			MessageID:        "sns-evil-cert",
			TopicARN:         topicARN,
			Message:          `{"eventType":"Delivery"}`,
			Timestamp:        "2026-12-02T12:00:00.000Z",
			SignatureVersion: "2",
			SigningCertURL:   "https://sns.us-east-1.amazonaws.com.evil.com/cert.pem",
		}
		raw := signSNSMessage(t, validCert.key, msg)
		if _, err := prodVerifier.Verify(context.Background(), raw); !errors.Is(err, ErrSNSInvalidSignature) {
			t.Fatalf("err = %v; want ErrSNSInvalidSignature", err)
		}
	})

	t.Run("rejects stale, far-future, and malformed timestamps", func(t *testing.T) {
		for _, tc := range []struct {
			name      string
			msgType   string
			timestamp string
		}{
			{"stale notification", "Notification", now.Add(-2 * time.Hour).Format(time.RFC3339Nano)},
			{"stale subscription confirmation", "SubscriptionConfirmation", now.Add(-2 * time.Hour).Format(time.RFC3339Nano)},
			{"far-future notification", "Notification", now.Add(15 * time.Minute).Format(time.RFC3339Nano)},
			{"unparseable timestamp", "Notification", "not-a-timestamp"},
		} {
			t.Run(tc.name, func(t *testing.T) {
				msg := &SNSMessage{
					Type:             tc.msgType,
					MessageID:        "sns-ts-" + tc.name,
					TopicARN:         topicARN,
					Message:          `{"eventType":"Delivery"}`,
					SubscribeURL:     server.URL + "/confirm?Token=t",
					Token:            "t",
					Timestamp:        tc.timestamp,
					SignatureVersion: "2",
					SigningCertURL:   server.URL + "/valid.pem",
				}
				raw := signSNSMessage(t, validCert.key, msg)
				if _, err := verifier.Verify(context.Background(), raw); !errors.Is(err, ErrSNSInvalidSignature) {
					t.Fatalf("Verify(%s) = %v; want ErrSNSInvalidSignature", tc.name, err)
				}
			})
		}
	})

	t.Run("rejects HTTP redirects on SigningCertURL and SubscribeURL", func(t *testing.T) {
		certRedirect := &SNSMessage{
			Type:             "Notification",
			MessageID:        "sns-redirect-cert",
			TopicARN:         topicARN,
			Message:          `{"eventType":"Delivery"}`,
			Timestamp:        now.Format(time.RFC3339Nano),
			SignatureVersion: "2",
			SigningCertURL:   server.URL + "/redirect.pem",
		}
		raw := signSNSMessage(t, validCert.key, certRedirect)
		if _, err := verifier.Verify(context.Background(), raw); !errors.Is(err, ErrSNSInvalidSignature) {
			t.Fatalf("Verify(redirect cert) = %v; want ErrSNSInvalidSignature", err)
		}

		before := confirmedCalls
		subRedirect := &SNSMessage{
			Type:             "SubscriptionConfirmation",
			MessageID:        "sns-redirect-sub",
			TopicARN:         topicARN,
			Token:            "tok-redir",
			Message:          "Confirm",
			SubscribeURL:     server.URL + "/redirect-confirm",
			Timestamp:        now.Format(time.RFC3339Nano),
			SignatureVersion: "2",
			SigningCertURL:   server.URL + "/valid.pem",
		}
		subRaw := signSNSMessage(t, validCert.key, subRedirect)
		verified, err := verifier.Verify(context.Background(), subRaw)
		if err != nil {
			t.Fatalf("Verify(sub redirect) = %v", err)
		}
		if err := verifier.ConfirmSubscription(context.Background(), verified); !errors.Is(err, ErrSNSConfirmFailed) {
			t.Fatalf("ConfirmSubscription(redirect) = %v; want ErrSNSConfirmFailed", err)
		}
		if confirmedCalls != before {
			t.Fatalf("redirected SubscribeURL was followed: confirmedCalls=%d want %d", confirmedCalls, before)
		}
	})

	t.Run("rejects unsupported SignatureVersion and untrusted SubscribeURL", func(t *testing.T) {
		for _, ver := range []string{"", "3"} {
			raw, _ := json.Marshal(&SNSMessage{
				Type:             "Notification",
				MessageID:        "sns-bad-ver",
				TopicARN:         topicARN,
				Message:          `{}`,
				Timestamp:        now.Format(time.RFC3339Nano),
				SignatureVersion: ver,
				Signature:        base64.StdEncoding.EncodeToString([]byte("sig")),
				SigningCertURL:   server.URL + "/valid.pem",
			})
			if _, err := verifier.Verify(context.Background(), raw); !errors.Is(err, ErrSNSInvalidSignature) {
				t.Fatalf("Verify(ver=%q) = %v; want ErrSNSInvalidSignature", ver, err)
			}
		}

		prodVerifier := NewSNSVerifier(topicARN)
		if err := prodVerifier.ConfirmSubscription(context.Background(), &SNSMessage{
			Type:         "SubscriptionConfirmation",
			SubscribeURL: "https://evil.example/confirm?Token=1",
		}); !errors.Is(err, ErrSNSInvalidSignature) {
			t.Fatalf("ConfirmSubscription(untrusted host) = %v; want ErrSNSInvalidSignature", err)
		}
	})
}

func TestDefaultAllowSNSURL(t *testing.T) {
	cases := []struct {
		raw        string
		requirePEM bool
		want       bool
	}{
		{"https://sns.us-east-1.amazonaws.com/SimpleNotificationService-1234.pem", true, true},
		{"https://sns.cn-north-1.amazonaws.com.cn/cert.pem", true, true},
		{"http://sns.us-east-1.amazonaws.com/cert.pem", true, false},
		{"https://sns.us-east-1.amazonaws.com:8443/cert.pem", true, false},
		{"https://sns.us-east-1.amazonaws.com.evil.example/cert.pem", true, false},
		{"https://evil.example/cert.pem", true, false},
		{"https://sns.us-east-1.amazonaws.com/cert.txt", true, false},
		{"https://sns.us-east-1.amazonaws.com/../cert.pem", true, false},
		{"https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=x&Token=y", false, true},
		{"http://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription", false, false},
	}
	for _, tc := range cases {
		parsed, err := url.Parse(tc.raw)
		if err != nil {
			t.Fatalf("url.Parse(%q): %v", tc.raw, err)
		}
		if got := defaultAllowSNSURL(parsed, tc.requirePEM); got != tc.want {
			t.Errorf("defaultAllowSNSURL(%q, %v) = %v; want %v", tc.raw, tc.requirePEM, got, tc.want)
		}
	}
}

func TestParseSESNotification(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)

	t.Run("parses permanent bounce", func(t *testing.T) {
		ev, err := ParseSESNotification(&SNSMessage{
			Type:      "Notification",
			Timestamp: "2026-12-02T11:59:00Z",
			Message:   `{"eventType":"Bounce","mail":{"messageId":"ses-b1"},"bounce":{"bounceType":"Permanent","bounceSubType":"General","feedbackId":"fb-1","timestamp":"2026-12-02T11:58:00Z","bouncedRecipients":[{"emailAddress":"User@Example.COM","status":"5.1.1"}]}}`,
		}, now)
		if err != nil {
			t.Fatalf("ParseSESNotification: %v", err)
		}
		if ev.EventType != "Bounce" || ev.BounceType != "Permanent" || ev.BounceSubType != "General" ||
			ev.ProviderMessageID != "ses-b1" || len(ev.Recipients) != 1 ||
			ev.Recipients[0].Email != "user@example.com" || ev.Recipients[0].Status != "5.1.1" {
			t.Fatalf("unexpected event: %+v", ev)
		}
	})

	t.Run("parses classic notificationType complaint", func(t *testing.T) {
		ev, err := ParseSESNotification(&SNSMessage{
			Type:      "Notification",
			Timestamp: "2026-12-02T11:59:00Z",
			Message:   `{"notificationType":"Complaint","mail":{"messageId":"ses-c1"},"complaint":{"complaintFeedbackType":"abuse","feedbackId":"fb-2","complainedRecipients":[{"emailAddress":"spam@example.com"}]}}`,
		}, now)
		if err != nil {
			t.Fatalf("ParseSESNotification: %v", err)
		}
		if ev.EventType != "Complaint" || ev.ComplaintType != "abuse" || len(ev.Recipients) != 1 || ev.Recipients[0].Email != "spam@example.com" {
			t.Fatalf("unexpected event: %+v", ev)
		}
	})

	t.Run("parses delivery", func(t *testing.T) {
		ev, err := ParseSESNotification(&SNSMessage{
			Type:      "Notification",
			Timestamp: "2026-12-02T11:59:00Z",
			Message:   `{"eventType":"Delivery","mail":{"messageId":"ses-d1"},"delivery":{"recipients":["ok@example.com"],"timestamp":"2026-12-02T11:58:30Z"}}`,
		}, now)
		if err != nil {
			t.Fatalf("ParseSESNotification: %v", err)
		}
		if ev.EventType != "Delivery" || len(ev.Recipients) != 1 || ev.Recipients[0].Email != "ok@example.com" {
			t.Fatalf("unexpected event: %+v", ev)
		}
	})

	t.Run("parses AmazonSnsSubscriptionSucceeded without mail.messageId", func(t *testing.T) {
		ev, err := ParseSESNotification(&SNSMessage{
			Type:      "Notification",
			Timestamp: "2026-12-02T11:59:00Z",
			Message:   `{"notificationType":"AmazonSnsSubscriptionSucceeded","message":"You have successfully subscribed your Amazon SNS topic"}`,
		}, now)
		if err != nil {
			t.Fatalf("ParseSESNotification(AmazonSnsSubscriptionSucceeded): %v", err)
		}
		if ev.EventType != "AmazonSnsSubscriptionSucceeded" || len(ev.Recipients) != 0 {
			t.Fatalf("unexpected event: %+v", ev)
		}
	})

	t.Run("rejects malformed notification", func(t *testing.T) {
		if _, err := ParseSESNotification(&SNSMessage{Type: "Notification", Message: `not-json`}, now); !errors.Is(err, ErrSNSInvalidPayload) {
			t.Fatalf("err = %v; want ErrSNSInvalidPayload", err)
		}
	})
}
