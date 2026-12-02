# ADR 0017: Outbound Mail Provider Boundary And Amazon SES Failover

- Status: Accepted
- Date: 2026-12-02

## Context

Zmail's Zmail-hosted outbound mail—personal mailbox sends, programmatic `/v1/outbound-mail-messages`,
transactional `/v1/emails` and `/v1/transactional-messages`, scheduled sends, SMTP gateway
submissions, and broadcasts—converges on a single sending boundary (`mailtransport.Transport` called
from `mailbox.(*service).sendWithConnection`). Until now, production deployments ran exclusively
through Cloudflare Email Sending on a single account with a ~1,000/day production quota.

Growing tenants need higher outbound capacity without forcing an all-or-nothing provider cutover or
changing behavior for organizations that stay on Cloudflare. Amazon SES (SESv2 API) provides high
throughput, raw MIME sending that preserves threading headers and inline attachments, and
asynchronous delivery/bounce/complaint notifications over Amazon SNS.

## Decision

1. **Single provider abstraction at the existing sending boundary.**
   Every Zmail-hosted outbound path continues to call `mailtransport.Transport` behind
   `mailbox.(*service).sendWithConnection`. `mailtransport.Cloudflare`, `mailtransport.SES`, and
   `mailtransport.Log` implement the same `Transport` interface and report the sending provider name
   on `mailtransport.Result.Provider`. Connected external mailboxes (Gmail/Outlook/SMTP) remain
   separate and untouched.

2. **Amazon SESv2 raw MIME transport.**
   `mailtransport.SES` calls the SESv2 `SendEmail` REST endpoint
   (`POST /v2/email/outbound-emails`) signed with AWS Signature Version 4 using typed startup
   configuration (`MAILBOX_SES_REGION`, `MAILBOX_SES_ACCESS_KEY_ID`, `MAILBOX_SES_SECRET_ACCESS_KEY`,
   optional `MAILBOX_SES_SESSION_TOKEN`, optional `MAILBOX_SES_CONFIGURATION_SET`, optional
   `MAILBOX_SES_ENDPOINT`). Credentials are never hardcoded, logged, or persisted in plaintext.
   Messages are serialized as RFC 5322 raw MIME (`Content.Raw.Data`) so custom headers,
   `Message-ID`, `In-Reply-To`, `References`, text/HTML alternatives, and inline/attached files are
   preserved intact, while `Bcc` travels only in `Destination.BccAddresses` and never in MIME
   headers.

3. **Per-organization outbound provider policy (opt-in, operator-audited).**
   Each organization carries `organizations.outbound_provider_policy` with default `cloudflare`,
   leaving existing organizations unchanged until an operator opts them in via
   `PUT /v1/operator/organizations/:id/outbound-provider` (requiring `operator:manage`, CSRF/Origin,
   and emitting an audit entry with before/after values). Supported policies:
   - `cloudflare`: always send via Cloudflare (or the organization's bound Cloudflare connection,
     or the process default transport in local development).
   - `ses`: always send via Amazon SES; fails with `transport.not_configured` if SES credentials are
     absent.
   - `cloudflare_then_ses`: attempt Cloudflare first; fail over to Amazon SES **only** when
     Cloudflare answered with an HTTP decision (`Responded == true`) that is a quota/rate-limit
     rejection (`429 Too Many Requests` or an explicit Cloudflare quota/rate-limit error) or a `5xx`
     server error (`500`–`599`).

4. **Failover safety boundary (no failover on content rejections or unknown outcomes).**
   Under `cloudflare_then_ses`, Zmail **never** fails over to SES when:
   - Cloudflare returns a `4xx` content, recipient, policy, or authentication rejection (such as
     `400`, `401`, `403`, `404`, `422`, permanent bounce, or provider suppression), because retrying
     rejected content on a second provider risks reputation damage and masks caller errors.
   - The Cloudflare call fails without an HTTP response (`Responded == false`, e.g., network drop or
     timeout), because Cloudflare may already have accepted the message and failing over would
     double-deliver it.
   - SES is not configured in the process, in which case the original Cloudflare error is returned.

5. **Provider attribution on outbound messages.**
   Both `mail_messages` and `transactional_messages` persist `outbound_provider` recording the
   provider that sent the message (`cloudflare`, `ses`, `log`, or `""` before a send finishes).
   `GET /v1/operator/outbound-messages` exposes `outbound_provider` for the Admin Console.

6. **SES event intake over verified Amazon SNS HTTPS webhooks.**
   `POST /v1/mail-delivery-events/ses` receives Amazon SNS HTTPS callbacks when
   `MAILBOX_SES_SNS_TOPIC_ARN` is configured (fail-closed `503 MAILBOX.INBOUND_DISABLED` when unset).
   Every request must pass:
   - Exact `TopicArn` match against `MAILBOX_SES_SNS_TOPIC_ARN`.
   - Strict `SigningCertURL` host validation (`https://sns.<region>.amazonaws.com/...pem`) and
     X.509 RSA signature verification (SNS `SignatureVersion` `1` or `2`) over the canonical SNS
     string-to-sign.
   - `SubscriptionConfirmation` validates `SubscribeURL` against the same SNS host allowlist before
     confirming.
   - Unsigned, tampered, or wrong-topic messages are rejected with
     `401 MAILBOX.INBOUND_SIGNATURE_INVALID`.
   - Verified SES `Bounce` (permanent) and `Complaint` notifications feed the same idempotent event
     and suppression pipeline as Cloudflare events (`mail_suppressions` and broadcast contact
     suppression), while `Delivery` updates message delivery status (`last_event`).

## Consequences

- Organizations that do not opt in experience zero behavior change.
- Failover adds at most one bounded HTTP round trip when Cloudflare returns 429/5xx, keeping latency
  predictable while absorbing Cloudflare daily quota exhaustion transparently.
- AWS SigV4 signing uses the existing `github.com/aws/aws-sdk-go-v2` dependency already present for
  object storage, introducing zero new supply-chain dependencies.
- Operators must verify sending domains and configure DKIM/SPF/SNS topics in Amazon SES before
  switching an organization to `ses` or `cloudflare_then_ses`.

## References

- [ADR 0009: Outbound Webhook Delivery Boundary](0009-outbound-webhook-delivery-boundary.md)
- [Operator Contract](../../../contracts/OPERATORS.md)
- [Mail Delivery Contract](../../../contracts/mail/DELIVERY.md)
