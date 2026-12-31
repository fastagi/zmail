# ADR 0016: Own-DNS Domain Onboarding Without Nameserver Delegation

- Status: Proposed
- Date: 2026-12-02

## Context

Today Zmail supports three custom-domain onboarding modes, all of which require the domain's authoritative DNS zone to live on Cloudflare:

1. **Operator-managed zone** (`mail_domains.mail_zone_id IS NULL`, `cloudflare_connection_id IS NULL`): the apex zone already exists inside the instance operator's Cloudflare account (`api/internal/modules/mailbox/zone_service.go`, `api/internal/infra/mailtransport/cloudflare_domains.go`, `docs/plans/mail-domains.md`).
2. **Self-serve managed zone** (`mail_domains.mail_zone_id` referencing `mail_zones`): Zmail calls `POST /zones` with `type: "full"` in the instance's Cloudflare account (`api/internal/infra/mailtransport/cloudflare_domains.go`, `api/internal/modules/mailbox/zone_service.go`), scans records, and waits for the customer to move the apex domain's nameservers at their registrar to Cloudflare (`*.ns.cloudflare.com`). Pending zones are polled by `mail:zone:work` and expire after 14 days (`docs/plans/cloudflare-self-serve-domains.plan.md`, `api/internal/bootstrap/operatorcommands/mail_zone.go`).
3. **Organization BYO Cloudflare account** (`mail_domains.cloudflare_connection_id` referencing `mail_cloudflare_connections`): the organization supplies a scoped API token for an active zone in its own Cloudflare account and deploys its own Email Worker (`api/internal/modules/mailbox/cloudflare_connection.go`, `docs/plans/organization-cloudflare.md`).

Requiring full nameserver delegation into Cloudflare creates severe adoption blockers:

- **Mainland China ICP-filed domains:** Domains hosting mainland websites or CDN endpoints behind Alibaba Cloud DNS or Tencent Cloud DNSPod rely on MIIT ICP filing alignment, domestic ISP split-view routing, and mainland CDN acceleration. Moving apex nameservers to Cloudflare's global anycast network breaks domestic split-view DNS, degrades mainland latency (Cloudflare China Network requires an Enterprise contract with JD Cloud and in-China nameservers), and can disrupt ICP compliance audits.
- **Enterprise and production web-DNS risk:** Customers with complex existing DNS zones (CDN, WAF, SaaS verification records, GeoDNS, internal automation, or compliance policies forbidding external DNS custodianship) refuse to hand over authoritative nameservers just to add email.
- **Operator DNS support surface:** Acting as authoritative DNS host for customer apex zones (`api/internal/modules/mailbox/dns_record_service.go`) forces Zmail to proxy and support general-purpose web DNS (`A`, `AAAA`, `CNAME`, `TXT`, `MX`) and exposes Zmail to blast-radius risk if a zone is deleted while still delegated (`MAILBOX.ZONE_STILL_DELEGATED`).

Meanwhile, a parallel lane is adding Amazon SES outbound sending to Zmail. This ADR evaluates whether Cloudflare can support external-DNS onboarding, designs an Amazon SES-backed own-DNS inbound and verification architecture that aligns with SES outbound, specifies DNS records and verification rules (including mainland-China DNS provider constraints), defines security controls against domain takeover, models cost, outlines migration paths for existing customers, and breaks delivery into testable slices.

## External Provider Feasibility Analysis

### Cloudflare Email Routing and Email Service on Non-Cloudflare Zones

Cloudflare cannot serve as the backend for customer-hosted ("keep your own DNS") onboarding for both technical and economic reasons:

1. **Cloudflare Partial (CNAME) setup plan and scope restrictions:**
   - Partial (CNAME) setup allows keeping authoritative DNS at a third-party provider while proxying individual subdomains through Cloudflare via `<host>.cdn.cloudflare.net` CNAMEs and verifying ownership with a `cloudflare-verify` TXT record.
   - Partial setup is available **only on Business ($200/month per zone) and Enterprise plans** — never on Free or Pro plans ([Cloudflare Partial (CNAME) setup](https://developers.cloudflare.com/dns/zone-setups/partial-setup/)).
   - Standard DNS rules (RFC 1034 / RFC 2181) forbid a CNAME at the zone apex (`@`) alongside `MX`/`TXT`/`NS`/`SOA` records unless the external DNS host implements flattening/ALIAS.
2. **Cloudflare Email Routing requires Cloudflare authoritative DNS (Full setup):**
   - Enabling Email Routing (`POST /zones/{zoneID}/email/routing/dns` in `api/internal/infra/mailtransport/cloudflare_domains.go`) expects Cloudflare to authoritatively create and lock root `MX` (`route1/2/3.mx.cloudflare.net`), `SPF` (`include:_spf.mx.cloudflare.net`), and `DKIM` records inside Cloudflare DNS ([Cloudflare Email Routing](https://developers.cloudflare.com/email-routing/)).
   - Partial (CNAME) zones are **not supported** for native Cloudflare Email Routing management, and Cloudflare rejects onboarding when external MX records exist (Error `2008`: non-Cloudflare MX records exist).
   - Email Routing limits also cap each zone at 30 domains (apex + subdomains combined for Email Routing and Email Sending), 25 MiB message size, and 50 recipients per message ([Cloudflare Email Routing](https://developers.cloudflare.com/email-routing/)).
3. **Cloudflare Email Service (Email Sending) requires Cloudflare authoritative DNS:**
   - Onboarding a domain to Cloudflare Email Sending (`POST /zones/{zoneID}/email/sending/subdomains` in `api/internal/infra/mailtransport/cloudflare_domains.go`) requires a **Full setup** on Cloudflare DNS so Cloudflare can provision its `cf-bounce` subdomain (`MX` + `SPF`), `DKIM`, and `_dmarc` records ([Cloudflare Email Service](https://developers.cloudflare.com/email-service/)).
   - Pricing: Workers Free restricts Email Sending strictly to verified destination addresses; Workers Paid ($5/month base) includes 3,000 free emails/month per account and bills **$0.35 per 1,000 outbound emails** thereafter ([Cloudflare Email Service](https://developers.cloudflare.com/email-service/)).
4. **Conclusion:** Even if Cloudflare offered partial-zone email hooks, $200/month per customer zone makes Cloudflare partial setup economically non-viable for multi-tenant SaaS ($20,000/month for 100 customer domains). External-DNS onboarding must use a provider built for record-only domain onboarding.

### Amazon SES Receiving and Sending on External DNS

Amazon SES is designed from the ground up for external-DNS domain onboarding (no nameserver delegation):

- **External DNS model:** Customers keep their authoritative DNS anywhere (DNSPod, Alibaba Cloud DNS, Route 53, GoDaddy, Namecheap, Cloudflare, self-hosted BIND) and add only DNS records: Easy DKIM CNAMEs, Custom `MAIL FROM` MX/TXT, SPF, DMARC, an MX record for inbound receiving, and a Zmail ownership TXT token ([Amazon SES Email Receiving](https://docs.aws.amazon.com/ses/latest/dg/receiving-email.html), [Amazon SES Easy DKIM](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dkim-easy.html)).
- **Regional inbound MX endpoints:** Amazon SES email receiving is available in 22 commercial AWS Regions (all GovCloud regions are excluded), each exposing `inbound-smtp.<region>.amazonaws.com` — including APAC regions `ap-northeast-1` (Tokyo) and `ap-southeast-1` (Singapore), US regions `us-east-1`/`us-west-2`, and EU regions `eu-west-1`/`eu-central-1` ([AWS SES Endpoints and Quotas](https://docs.aws.amazon.com/general/latest/gr/ses.html), [SES MX Record](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-mx-record.html)).
- **Identity and receipt rule quotas (verified against AWS SES Service Quotas):**
  - **Verified identities per AWS Region:** 10,000 domains/addresses per account per region ([Amazon SES Service Quotas](https://docs.aws.amazon.com/ses/latest/dg/quotas.html)).
  - **Receipt rule sets per account:** 40 (only **1** active at a time); **rules per rule set:** 200; **recipients per rule:** 500; **actions per rule:** 10 — all receiving rule quotas are **non-adjustable** ([Amazon SES Service Quotas](https://docs.aws.amazon.com/ses/latest/dg/quotas.html)).
  - **Critical catch-all rule behavior:** Leaving a receipt rule's `Recipients` list empty matches **all recipients on all verified domains** in that SES region ([Amazon SES Receipt Rules](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-receipt-rules.html)). This avoids hitting the non-adjustable 200-rule / 500-recipient ceiling and eliminates SES control-plane mutations on every mailbox create/delete.
- **Message size and action limits:**
  - `S3Action`: up to **40 MB** raw RFC 2045/5322 MIME object written to Amazon S3 ([SES S3 Action](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-action-s3.html)).
  - `SNSAction` inline email payload: **150 KB** max (10 KB headers); `LambdaAction` headers: **50 KB** max ([Amazon SES Service Quotas](https://docs.aws.amazon.com/ses/latest/dg/quotas.html)). Therefore `S3Action` is mandatory for storing real-world emails with attachments; SNS/Lambda carries only the alert metadata (`bucketName`, `objectKey`, `recipients`, and authentication/malware verdicts).
  - Supporting AWS resources (`SNS`, `Lambda`, `KMS`) must reside in the same AWS Region as the SES receiving endpoint; only the S3 bucket may be cross-region if explicitly permitted ([SES Email Receiving Concepts](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-concepts.html)).
- **Existing Go SDK alignment:** `api/go.mod` already depends on `github.com/aws/aws-sdk-go-v2`, `credentials`, `service/s3`, and `smithy-go` (used by `api/internal/infra/storage/r2.go`). Only `service/sesv2` (shared with the parallel SES outbound lane) and `service/sqs` need to be added.

## Decision

### 1. First-Class Own-DNS Onboarding Mode (`external_dns`) Backed by Amazon SES

1. Introduce an explicit DNS/provider onboarding mode on `mail_domains` (`dns_mode`):
   - `cloudflare_operator` — existing operator-managed Cloudflare zone (`mail_zone_id IS NULL`, `cloudflare_connection_id IS NULL`).
   - `cloudflare_managed` — existing self-serve Cloudflare full-NS zone (`mail_zone_id IS NOT NULL`).
   - `cloudflare_byo` — existing organization BYO Cloudflare connection (`cloudflare_connection_id IS NOT NULL`).
   - `external_dns_ses` — **new own-DNS mode**: customer keeps authoritative DNS at their current provider and configures only MX (for `send_receive`), Easy DKIM CNAMEs, Custom `MAIL FROM`, SPF, DMARC, and a Zmail verification TXT record. Outbound uses the parallel lane's Amazon SESv2 transport; inbound uses the Amazon SES receipt-rule pipeline defined in Decision 2.
2. Existing Cloudflare modes remain supported with zero breaking changes. When `MAILBOX_SES_OWN_DNS_ENABLED=true`, `external_dns_ses` becomes the default recommended onboarding option in the console for new custom domains, alongside "Move DNS to Zmail (Cloudflare)" and "Connect your own Cloudflare account".
3. Both `capability = "send_receive"` and `capability = "send_only"` are supported identically to Cloudflare domains (`api/internal/domain/mail_domain.go`): `send_only` omits the inbound `MX` record requirement and never accepts inbound SES mail for the domain. Upgrading `send_only` to `send_receive` via `POST /v1/mail-domains/:domain_id/receiving` simply adds the SES inbound `MX` record to the domain's required check set and transitions `status` to `pending` until the customer publishes the MX record and verification passes (no per-mailbox routing rules are needed).

### 2. Inbound Pipeline via Amazon SES Receipt Rules into Existing Zmail Ingestion

```
External MTA --SMTP--> Amazon SES (inbound-smtp.<region>.amazonaws.com)
                            |
                            | Active Rule Set (1 global catch-all rule, empty Recipients)
                            | Action: S3Action (raw MIME <= 40 MB -> private S3 bucket, 7d lifecycle)
                            |         + built-in TopicArn alert notification (JSON metadata + verdicts)
                            v
                       Amazon SNS Topic
                            |
                            v
                       Amazon SQS Queue (+ Dead-Letter Queue after 5 receives)
                            |
                            | Long-poll pull (aws-sdk-go-v2/service/sqs + service/s3)
                            v
                  Zmail API worker: `mail:ses-inbound:work`
                            |
                            | 1. Validate bucket/prefix, notificationType == "Received", virusVerdict != FAIL
                            | 2. S3 HeadObject / size guard (<= MaxInboundBytes) -> GetObject raw RFC 5322
                            | 3. Fan out per receipt.recipients[i]
                            | 4. Verify domain is verified + send_receive + accepts SES inbound
                            | 5. Call extracted `service.ingestInbound(ctx, mailbox, domain, raw)`
                            v
        Existing Zmail inbound transaction (`api/internal/modules/mailbox/service.go`):
        parseMail -> CreateInboundMessage (dedupe on mailbox_id+dedupe_key) ->
        mail_messages + mail_attachments + mail_message_sources ->
        afterInboundStored (triage enqueue, agent events, webhooks) ->
        publishMailReceived (syncfeed EventBus + web push)
```

#### Why SNS -> SQS -> Go Worker (`mail:ses-inbound:work`) Over Alternatives

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| **A. SES -> S3 + SNS -> SQS -> Go worker (`mail:ses-inbound:work`)** | Matches Zmail's existing worker pattern (`mail:zone:work`, `mail:broadcast:work`, `mail:triage:work` in `api/internal/bootstrap/operatorcommands/` and `deploy/self-host/compose.yaml`); reuses `aws-sdk-go-v2/service/s3` already in `api/go.mod`; durable retry + DLQ + natural backpressure; works behind private VPC/NAT with no public SNS callback endpoint and zero `SigningCertURL` SSRF surface; zero extra Lambda runtime to build/deploy. | Adds one SQS queue + worker process; sub-second-to-2s delivery latency via SQS long polling (negligible for email). | **Accepted** |
| **B. SES -> S3 + SNS -> HTTPS `POST /v1/ses-inbound-events`** | No SQS queue or poller; direct push into API. | Requires X.509 certificate download & signature verification (`SigningCertURL` SSRF hardening against `^https://sns\.[a-z0-9-]+\.amazonaws\.com/` per [AWS SNS Signature Verification](https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html)), `SubscriptionConfirmation` handshake handling, and S3 download inside HTTP request latency budget; loses durable DLQ on API downtime past SNS retry window. | Rejected |
| **C. SES -> S3 + AWS Lambda bridge -> existing `POST /v1/inbound-mail-messages`** | Reuses exact HMAC webhook contract (`deploy/cloudflare/email-worker/worker.js`) with minimal inbound API changes. | Introduces a second deployable AWS compute artifact (Lambda bundle, IAM execution role, runtime upgrades, CloudWatch logs, secret rotation); still requires API changes for provider isolation and multi-recipient fan-out. | Rejected |

#### Connecting Cleanly to Existing Inbound Seams

1. **Shared internal ingestion seam:** Extract lines 1258–1326 of `api/internal/modules/mailbox/service.go` (`FindMailboxByAddress` -> domain check -> `parseMail` -> `CreateInboundMessage` + `afterInboundStored` -> `publishMailReceived`) into an internal method `ingestInbound(ctx, source InboundSource, recipient string, raw []byte) (*domain.MailMessage, bool, error)`. Both the Cloudflare HTTP handler (`POST /v1/inbound-mail-messages` and `POST /v1/cloudflare-connections/:connection_id/inbound-mail-messages`) and `mail:ses-inbound:work` call this exact method, guaranteeing identical MIME parsing (`api/internal/modules/mailbox/mime.go`), deduplication (`idx_mail_messages_dedupe` on `(mailbox_id, dedupe_key)`), attachment storage (`mail_attachments`), raw source persistence (`mail_message_sources`), AI triage queueing, agent events, webhooks, and real-time syncfeed/push notifications.
2. **Multi-recipient fan-out:** SES delivers a single S3 object for a message addressed to multiple recipients (`receipt.recipients` contains every envelope `RCPT TO` matching the rule). The worker iterates over each lowercased recipient and invokes `ingestInbound` independently. Because `idx_mail_messages_dedupe` is scoped per `(mailbox_id, dedupe_key)` (`api/internal/modules/mailbox/repository.go:478-534`), retries of partially succeeded multi-recipient batches are idempotent — already-stored mailboxes return `duplicate: true` without re-triggering triage, webhooks, or push notifications.
3. **Unknown recipients and backscatter prevention:** Unlike Cloudflare Email Worker (which runs synchronously inside SMTP `DATA` and calls `message.setReject('Mailbox does not exist')` on API `404` per `deploy/cloudflare/email-worker/worker.js:63-68`), SES `S3Action` runs after SMTP `250 OK`. When `FindMailboxByAddress` returns `ErrMailRecipientNotFound`, `mail:ses-inbound:work` logs a structured metric (`ses_inbound_recipient_not_found`), deletes the S3 object/acks the SQS message, and **does not generate an asynchronous DSN bounce** (which would create backscatter spam against forged senders). If strict recipient bounce is later required for enterprise customers, an optional synchronous `LambdaAction` (`InvocationType: RequestResponse`, 30-second timeout, returning `CONTINUE` or `STOP_RULE_SET` per [SES Lambda Action](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-action-lambda.html)) followed by a conditional `BounceAction` gated on `spfVerdict=PASS || dkimVerdict=PASS` can be added ahead of `S3Action` without altering the downstream worker.
4. **Message size limit (5 MiB vs SES 40 MB):** Today Zmail enforces `MaxInboundBytes = 5 * 1024 * 1024` (`api/internal/modules/mailbox/service.go:31`) because `mail_message_sources.raw` and `mail_attachments.content` are stored in PostgreSQL `bytea`. Before calling `s3.GetObject`, `mail:ses-inbound:work` checks object size via `HeadObject` (or capped `io.LimitReader(body, MaxInboundBytes+1)`). Objects exceeding `MaxInboundBytes` are rejected cleanly with metric `ses_inbound_too_large` and acked (not retried into the DLQ). Raising the limit toward 25–40 MiB is an orthogonal follow-up requiring S3/R2 offloading of `mail_message_sources` and `mail_attachments`. **Update (2026-12-31):** `MaxInboundBytes` is now 40 MiB and attachments 25 MiB while both stay in `bytea`; see `docs/plans/large-attachments.plan.md` for why offloading was deferred and when it becomes due.
5. **Verdict filtering:** The worker inspects the SES receipt JSON (`receipt.virusVerdict`, `spamVerdict`, `spfVerdict`, `dkimVerdict`, `dmarcVerdict` per [SES Receipt Notification Contents](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-notifications-contents.html)). Any message with `virusVerdict.status == "FAIL"` is dropped before `GetObject`/parsing and audited with a counter. Messages with `spamVerdict.status == "FAIL"` are still delivered (or tagged for future triage once verdict columns are added; see `contracts/mail/TRIAGE_AND_AGENTS.md:97`) unless an organization opts into strict spam drop.
6. **Provider isolation on inbound:** `ingestInbound` enforces the domain's `dns_mode` and `inbound_transition`:
   - Cloudflare platform route (`POST /v1/inbound-mail-messages`) rejects domains whose `dns_mode == external_dns_ses` (unless `inbound_transition == "dual"` during migration).
   - `mail:ses-inbound:work` rejects domains whose `dns_mode != external_dns_ses` (unless `inbound_transition == "dual"`), or whose `status != "verified"`, or whose `capability != "send_receive"`.
   - S3 `bucketName` and `objectKey` prefix in the SQS/SNS JSON must strictly match configured `MAILBOX_SES_INBOUND_BUCKET` and `MAILBOX_SES_INBOUND_PREFIX`, preventing arbitrary S3 reads even if a rogue message reaches the queue.
7. **S3 object lifecycle:** Configure a 7-day S3 Lifecycle expiration rule on the inbound bucket (and delete objects immediately on permanent drop/successful ingest or retain for 7 days for replay/forensics). This bounds storage cost near zero.
8. **Alignment with parallel SES outbound lane:** Both outbound and inbound use the **same AWS Region** (`MAILBOX_SES_REGION`, recommended `ap-northeast-1` or `ap-southeast-1` for APAC/China-adjacent deployments, or operator-chosen commercial SES receiving region) and the **same SESv2 domain identity** created via `CreateEmailIdentity`. Outbound SES bounce/complaint/delivery notifications (via SES Configuration Set -> SNS -> SQS or delivery-events adapter) feed the existing `RecordDeliveryEvent` pipeline (`api/internal/modules/mailbox/delivery_event.go:168-285`), preserving Zmail's per-organization bounce/complaint health pause.

### 3. Required Customer DNS Records and Verification Architecture

#### DNS Records Required from the Customer

Assume customer domain `D` (either apex `example.com` or subdomain `mail.example.com`), apex `A = publicsuffix.EffectiveTLDPlusOne(D)`, SES region `<region>`, and per-organization verification token `<verify_token>`.

| # | Purpose | When Required | Type | FQDN (`name`) | Relative Host (if `D == A`) | Value (`content`) | Priority |
|---|---|---|---|---|---|---|---|
| 1 | `verification` | Always (`send_receive` & `send_only`) | `TXT` | `_zmail-verify.<D>` | `_zmail-verify` | `zmail-verify=<verify_token>` | — |
| 2 | `receiving` | `send_receive` only | `MX` | `<D>` | `@` | `inbound-smtp.<region>.amazonaws.com` | `10` |
| 3 | `sending` (Easy DKIM #1–3) | Always | `CNAME` (x3) | `<tok1..3>._domainkey.<D>` | `<tok1..3>._domainkey` | `<tok1..3>.dkim.amazonses.com` | — |
| 4 | `sending` (Custom MAIL FROM MX) | Always | `MX` | `zmail-bounce.<D>` | `zmail-bounce` | `feedback-smtp.<region>.amazonaws.com` | `10` |
| 5 | `sending` (Custom MAIL FROM SPF) | Always | `TXT` | `zmail-bounce.<D>` | `zmail-bounce` | `v=spf1 include:amazonses.com ~all` | — |
| 6 | `sending` (Header-domain SPF) | Recommended / checked | `TXT` | `<D>` | `@` | `v=spf1 include:amazonses.com ~all` (merged into existing SPF if present) | — |
| 7 | `dmarc` | Always | `TXT` | `_dmarc.<D>` | `_dmarc` | `v=DMARC1; p=none;` (any valid `v=DMARC1` record satisfies) | — |

Design notes on these records:

- **Why Easy DKIM CNAMEs instead of raw DKIM TXT:** SES Easy DKIM uses 2048-bit RSA keys by default ([SES Easy DKIM](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dkim-easy.html)), signs with `d=<D>` (achieving DMARC DKIM alignment), rotates keys without customer action, and avoids 255-byte TXT chunking failures on DNSPod and Alibaba Cloud DNS because the customer only publishes short CNAME targets (`<32-char-token>.dkim.amazonses.com`).
- **Why `zmail-bounce.<D>` for Custom MAIL FROM:** Default SES `MAIL FROM` uses `<region>.amazonses.com`, which fails DMARC SPF alignment ([SES Custom MAIL FROM](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html)). Using a dedicated `zmail-bounce.<D>` subdomain (instead of `mail.<D>`) avoids colliding with existing customer `mail.<D>` webmail or MX records, passes relaxed DMARC SPF alignment with `From: *@<D>`, and isolates bounce handling cleanly.
- **Root SPF merging (RFC 7208):** A domain must have **at most one** `v=spf1` TXT record (RFC 7208 §3.2 — multiple `v=spf1` TXT records trigger `PermError`). During preview (`POST /v1/mail-domain-previews`) and verification, Zmail reads existing TXT records on `<D>`. If an existing SPF record exists (e.g., `v=spf1 include:_spf.google.com ~all`), Zmail displays the exact **merged** SPF value (`v=spf1 include:_spf.google.com include:amazonses.com ~all`) and warns if the merged record approaches RFC 7208's 10-DNS-lookup limit. (Because Custom `MAIL FROM` aligns SPF on `zmail-bounce.<D>` and Easy DKIM aligns `d=<D>`, DMARC passes even before apex SPF is merged; still, merging `include:amazonses.com` on `<D>` prevents false failures on legacy receivers that evaluate header-domain SPF.)
- **Relative host computation for subdomains:** If `D = mail.example.com` under apex `A = example.com`, Zmail computes the suffix relative to `A` (`_zmail-verify.mail`, `mail`, `<tok>._domainkey.mail`, `zmail-bounce.mail`, `_dmarc.mail`) so customers pasting into Alibaba Cloud DNS, DNSPod, GoDaddy, or Namecheap do not accidentally double-append `.example.com`.

#### Two-Stage Verification Flow and Public DNS Verifier

Unlike Cloudflare modes — which query Cloudflare's private DNS API via `DomainProvider.ListRecords` (`api/internal/modules/mailbox/domain_service.go:557-708`) — own-DNS verification queries **public DNS** through a pluggable `PublicDNSResolver` interface (backed by Go `net.Resolver` dialing configured neutral public recursive resolvers with a 5-second per-lookup timeout, plus `sesv2.GetEmailIdentity`):

1. **Stage 1 — Ownership proof before SES identity creation (anti-squatting gate):**
   - `POST /v1/mail-domains` with `dns_mode: "external_dns_ses"` creates a `pending` `mail_domains` row with a freshly generated 32-byte `crypto/rand` base64url `verification_token`, **without calling `sesv2.CreateEmailIdentity` yet**.
   - Until `_zmail-verify.<D>` resolves via `LookupTXT` to `zmail-verify=<verification_token>`, Zmail does not touch AWS SES (preventing unauthenticated or squatting orgs from polluting the 10,000-identity SES regional quota or interfering with another org's domain).
   - Once `_zmail-verify.<D>` matches on `POST /v1/mail-domains/:domain_id/checks` (or background poll), Zmail atomically claims SES provisioning for this `(org, domain)`, calls `sesv2.CreateEmailIdentity` (with Easy DKIM 2048-bit enabled) and `sesv2.PutEmailIdentityMailFromAttributes` (`MailFromDomain: "zmail-bounce." + D`, `BehaviorOnMxFailure: USE_DEFAULT_VALUE`), persists the 3 returned DKIM tokens in `mail_domains`, and returns the full record checklist (`verification`, `receiving`, `sending`, `dmarc`).
   - *UX optimization:* Because a single-pass customer setup is smoother than two separate visits to the DNS panel, Zmail can optionally allow immediate `CreateEmailIdentity` **only after** checking that no other organization holds a `verified` domain or ancestor/descendant on `D` AND enforcing a strict per-org pending own-DNS cap (e.g., max 3 unverified claims, 14-day TTL) — **while still strictly requiring `_zmail-verify.<D>` to pass before marking `verified`**. This gives customers all 7 records on screen in one shot while preserving full takeover protection (see Security section). We adopt this **single-screen UX with strict `_zmail-verify` gate** when no competing SES identity exists, and fall back to **Stage-1-first** whenever `D` already has an active SES identity or competing pending claim.
2. **Stage 2 — Record-by-record evaluation (`POST /v1/mail-domains/:domain_id/checks`):**
   - Reuses the existing `MailDomainRecord{Purpose, Type, Name, Content, Priority, Status, Found}` shape (`api/internal/domain/mail_domain.go:49-58`), adding `Purpose = "verification"` and `RelativeName` (computed from apex).
   - **`verification` TXT:** `LookupTXT("_zmail-verify." + D)` — `ok` if any TXT record equals `zmail-verify=<token>` (constant-time compare); `missing` if absent; `conflict` if another `zmail-verify=` token is present without ours.
   - **`receiving` MX (`send_receive` only):** `LookupMX(D)` — `ok` if `inbound-smtp.<region>.amazonaws.com` (case-insensitive, trailing dot trimmed) is present AND no non-SES MX host exists. If any foreign MX host exists alongside or instead of SES MX, mark `conflict` with the foreign host in `found` (mirroring `api/internal/modules/mailbox/domain_service.go:656-683`).
   - **`sending` Easy DKIM (3 CNAMEs):** `LookupCNAME("<tok>._domainkey." + D)` matches `<tok>.dkim.amazonses.com` (trailing dot trimmed) for each token AND `sesv2.GetEmailIdentity` reports `DkimAttributes.Status == "SUCCESS"` and `VerifiedForSendingStatus == true`. If DNS matches locally but SES still reports `PENDING`, keep record `pending`/`missing` with informative `last_error_code = "domain.provider_propagating"` so the customer knows AWS is still polling DNS.
   - **`sending` Custom MAIL FROM:** `LookupMX("zmail-bounce." + D)` equals `feedback-smtp.<region>.amazonaws.com`, `LookupTXT("zmail-bounce." + D)` includes `include:amazonses.com`, AND `sesv2.GetEmailIdentity` reports `MailFromAttributes.MailFromDomainStatus == "SUCCESS"`.
   - **`sending` Root SPF:** `LookupTXT(D)` — count TXT records starting with `v=spf1` (case-insensitive): `0` -> `missing`; `>1` -> `conflict` (RFC 7208 multiple-SPF error); `1` containing `include:amazonses.com` -> `ok`; `1` missing `include:amazonses.com` -> `conflict` with `found` set to the current SPF value (and UI shows the merged string).
   - **`dmarc` TXT:** `LookupTXT("_dmarc." + D)` — count records starting with `v=dmarc1` (case-insensitive): `1` -> `ok`; `0` -> `missing`; `>1` -> `conflict` (RFC 7489 multiple-DMARC error).
   - **Domain status transition:** Only when **all** required records are `ok` AND SES identity `VerifiedForSendingStatus == true` AND `DkimAttributes.Status == "SUCCESS"` does Zmail atomically mark `mail_domains.status = "verified"` and set `verified_at`.
3. **Background polling and continuous drift detection:**
   - Extend `mail:zone:work` (or add a companion pass in the same worker loop) to:
     - Poll `pending` `external_dns_ses` domains every 10 minutes; auto-expire unverified claims older than 14 days (and call `sesv2.DeleteEmailIdentity` if no other verified domain uses it).
     - Periodically re-check `verified` `external_dns_ses` domains (every 24 hours). If `_zmail-verify`, MX, or DKIM is removed or hijacked, regress `status` to `pending`, record `last_error_code`, and halt new mailbox creation (and if `_zmail-verify` was removed/replaced, suspend inbound/outbound for that domain until re-verified).

### 4. Mainland China ICP-Filed Domains and Chinese DNS Providers

Keeping authoritative DNS at the customer's domestic provider directly solves mainland China ICP onboarding:

1. **Preserving ICP filing and domestic web routing:**
   - Mainland China cloud providers (Alibaba Cloud, Tencent Cloud) validate registrar and DNS compliance during ICP filing audits and tie mainland CDN/OSS/WAF acceleration to domestic authoritative DNS lines ([Alibaba Cloud ICP Filing](https://www.alibabacloud.com/help/en/icp-filing/), [Cloudflare China Network](https://developers.cloudflare.com/china-network/)).
   - Because `external_dns_ses` never changes apex `NS` records and never touches `A`/`AAAA`/`CNAME` web records, customers retain their MIIT ICP filing, domestic CDN, and ISP split-view routing untouched.
2. **Provider-specific handling for Alibaba Cloud DNS (`*.hichina.com`, `*.alidns.com`) and Tencent Cloud DNSPod (`*.dnspod.net`):**
   - **Split-horizon resolution lines (`Default` line rule):** Both Alibaba Cloud DNS and DNSPod support ISP/region resolution lines (Telecom, Unicom, Mobile, Overseas, Default). Both providers document that omitting the **Default** line causes resolution failure for resolvers outside the selected ISP/region ([Alibaba Cloud DNS Resolution Lines](https://www.alibabacloud.com/help/en/dns/intelligent-dns-resolution), [Tencent Cloud DNSPod Split Zones](https://www.tencentcloud.com/document/product/1427/56176)). Every Zmail DNS guide and record card for DNSPod/Alibaba Cloud DNS **must** explicitly require setting the resolution line to **Default** for all mail records (`_zmail-verify`, `MX`, DKIM `CNAME`, `zmail-bounce`, `SPF`, `_dmarc`).
   - **Apex (`@`) CNAME vs MX/TXT conflict:** Mainland websites behind a CDN frequently configure a `CNAME` at `@`. Alibaba Cloud DNS permits adding `@` `CNAME` alongside `@` `MX` on the Default line but explicitly warns that local DNS resolvers prioritizing CNAME cause intermittent or total email loss ([Alibaba Cloud DNS Record Conflicts](https://www.alibabacloud.com/help/en/dns/conflict-rules-for-different-types-of-dns-records)). DNSPod enforces RFC 1034/1035 conflict rules on CNAME coexistence ([Tencent Cloud DNSPod Record Conflicts](https://www.tencentcloud.com/document/product/1427/56173)). Therefore:
     - `POST /v1/mail-domain-previews` must additionally query `LookupCNAME(name)` (and detect CNAME at apex or target name) and return `has_cname_conflict: bool`.
     - When `has_cname_conflict` is true, the UI warns the customer to either replace the apex `CNAME` with an `ALIAS`/`A` record or onboard a subdomain (e.g., `mail.example.com`) for Zmail.
   - **TXT 255-byte string limit:** RFC 1035 limits each TXT character-string to 255 bytes; Alibaba Cloud DNS caps public TXT record values at 512 characters and requires multi-string quoting past 255 characters ([Alibaba Cloud DNS TXT Records](https://www.alibabacloud.com/help/en/dns/add-a-dns-record)), and DNSPod follows the 255-byte string rule. Using **SES Easy DKIM CNAMEs** completely avoids raw 2048-bit DKIM TXT records (~400+ chars), and Zmail keeps `_zmail-verify` (~56 chars), `zmail-bounce` SPF (~35 chars), and `_dmarc` (~17 chars) well below 255 bytes.
   - **Relative Host (`RR`) display and auto-detected registrar guides:** `POST /v1/mail-domain-previews` performs `LookupNS(apex)` (matching the existing pattern in `web/src/features/mailbox/components/mail-zone-nameservers.tsx`) to detect `alidns.com`/`hichina.com` (Alibaba Cloud DNS), `dnspod.net` (Tencent Cloud DNSPod), `hwclouddns.com` (Huawei Cloud), `domaincontrol.com` (GoDaddy), `registrar-servers.com` (Namecheap), or `ns.cloudflare.com` (Cloudflare), and auto-opens the matching provider guide with copyable **relative Host (`RR`)** values (`@`, `_zmail-verify`, `<tok>._domainkey`, `zmail-bounce`, `_dmarc`).
   - **AWS Region selection for mainland-China traffic:** Deploy SES receiving and sending in `ap-northeast-1` (Tokyo) or `ap-southeast-1` (Singapore) for deployments serving mainland-China customers so SMTP connections from/to major Chinese mail providers (QQ Mail, NetEase 163, Alimail, WeCom/Exmail) have low round-trip latency and avoid trans-Pacific packet loss. (AWS China regions `cn-north-1`/`cn-northwest-1` operate in a separate partition and do not share global SES receiving endpoints.)

### 5. Security Model (Domain Takeover, Verification Tokens, Isolation)

1. **Eliminating pending-claim domain squatting:**
   - Currently `mail_domains` enforces a global unique index `idx_mail_domains_name` (`api/database/migrations/2026_11_17_150000_create_mail_domains.go:29`). Under own-DNS onboarding, an attacker could add `victim.com` in `pending` state to block the real owner from onboarding it.
   - **Fix:** Replace `idx_mail_domains_name` with two indexes:
     - `UNIQUE (name) WHERE status = 'verified'` (`idx_mail_domains_verified_name`) — at most one organization may hold a verified domain at any time.
     - `UNIQUE (organization_id, name)` (`idx_mail_domains_org_name`) — one organization cannot create duplicate pending rows for the same domain.
     - Keep global uniqueness on `mail_zones(name)` so Cloudflare managed zones keep their existing race-free invariant (`api/internal/modules/mailbox/zone_repository.go`).
   - Multiple organizations may simultaneously hold `pending` `external_dns_ses` claims on an unverified domain, each with its own independent `verification_token`. When the legitimate owner publishes its token and verifies, `UPDATE mail_domains SET status = 'verified'` wins under `idx_mail_domains_verified_name`, and any competing `pending` claims on the same domain (or ancestor/descendant) are marked failed/removed.
2. **Cryptographic verification tokens and anti-dangling-DNS rules:**
   - Generate `verification_token` per `(organization_id, domain_id)` using 32 bytes from `crypto/rand`, base64url-encoded without padding (43 characters, 256 bits of entropy). Never derive tokens predictably from domain name or org ID, and never reuse a token after domain deletion.
   - Never accept `sesv2.GetEmailIdentity.VerifiedForSendingStatus == true` alone as proof of ownership. Always verify `_zmail-verify.<D>` matches this row's `verification_token` using `subtle.ConstantTimeCompare`.
   - On `DELETE /v1/mail-domains/:domain_id` for an `external_dns_ses` domain, call `sesv2.DeleteEmailIdentity(D)` (provided no other verified row exists for `D`) so stale Easy DKIM CNAMEs left in a former customer's DNS cannot authenticate a future tenant.
3. **Preventing SES parent/subdomain inheritance hijacking:**
   - In Amazon SES, verifying `example.com` implicitly authorizes sending and receiving for any subdomain `*.example.com` within the same AWS account.
   - **Rule:** Before verifying or creating an SES identity for `D`, check `mail_domains` for any **other organization's** verified domain that is an ancestor of `D` (e.g., `example.com` when connecting `sub.example.com`) or a descendant of `D` (e.g., `sub.example.com` when connecting `example.com`). If another organization holds a verified ancestor or descendant under the same apex (`publicsuffix.EffectiveTLDPlusOne(D)`), refuse with `409 MAILBOX.DOMAIN_TAKEN` unless explicitly authorized (not supported in v1). Within the *same* organization, both apex and subdomains are allowed, each requiring its own `_zmail-verify` token.
4. **Inbound/outbound provider isolation and reputation blast radius:**
   - Outbound transport selection (`sendWithConnection` in `api/internal/modules/mailbox/cloudflare_connection.go:208-227`) routes strictly by `domain.DNSMode`: `external_dns_ses` domains send exclusively through the SESv2 transport (never Cloudflare); Cloudflare domains send exclusively through Cloudflare (platform or BYO connection).
   - Tag every SES outbound send with an SES Configuration Set / `EmailTags` carrying `zmail_org_id` and `zmail_domain_id` so SES bounce/complaint notifications map cleanly into Zmail's per-organization bounce/complaint health pause (`api/internal/modules/mailbox/delivery_event.go:168-285`), containing noisy-neighbor reputation damage on the shared AWS SES account.
5. **Public DNS resolver hardening:**
   - `PublicDNSResolver` uses explicit timeouts (5s per lookup, bounded concurrency via `errgroup`), rejects non-FQDN/control-character labels before querying, caps inspected TXT records per name (e.g., 50 records / 8 KiB total), and normalizes trailing dots and ASCII case before comparison.

### 6. Migrating Existing Customers

Zero existing customers are forced to migrate; all three Cloudflare paths remain operational. For existing `cloudflare_managed` (`mail_zones`) customers who want to move their authoritative DNS back to DNSPod, Alibaba Cloud DNS, or another provider without mail downtime, Zmail provides an explicit **Move to Own DNS** cutover workflow:

1. **Prepare target DNS (zero traffic impact):**
   - Customer exports existing non-mail records from `GET /v1/mail-zones/:zone_id/dns-records` and recreates them at their target DNS provider.
   - Zmail initiates migration on the `mail_domains` row: sets `inbound_transition = 'dual'` (temporarily accepting inbound from **both** Cloudflare Email Worker and AWS SES), generates `verification_token`, calls `sesv2.CreateEmailIdentity` + Custom `MAIL FROM`, and displays the own-DNS records to pre-populate at the target DNS provider.
   - At the target DNS provider, the customer adds `_zmail-verify.<D>`, the 3 SES Easy DKIM CNAMEs, `zmail-bounce.<D>` MX+TXT, SES inbound MX (`10 inbound-smtp.<region>.amazonaws.com`), DMARC, and a transitional merged SPF (`v=spf1 include:_spf.mx.cloudflare.net include:amazonses.com ~all`).
2. **Switch registrar nameservers:**
   - Customer changes registrar NS from `mail_zones.name_servers` (`*.ns.cloudflare.com`) back to `mail_zones.original_name_servers` (or new provider NS).
   - During the 24–48 hour NS/MX TTL propagation window, sending MTAs with cached Cloudflare NS deliver via Cloudflare Email Worker, while MTAs with updated NS deliver via Amazon SES; `inbound_transition = 'dual'` accepts both seamlessly, and `idx_mail_messages_dedupe` prevents duplicates if a sender retries across paths.
   - Outbound stays on Cloudflare until SES Easy DKIM verifies, then switches to SES once `sesv2.GetEmailIdentity` reports `SUCCESS` (the transitional SPF covers both during cutover).
3. **Complete cutover and release old Cloudflare zone:**
   - Once `LookupNS(apex)` confirms no `*.ns.cloudflare.com` remains and `POST /v1/mail-domains/:domain_id/checks` passes all `external_dns_ses` checks (and after optional 48h grace window), Zmail transitions the domain to `dns_mode = 'external_dns_ses'`, `inbound_transition = 'none'`, `mail_zone_id = NULL`, and clears Cloudflare `routing_rule_id` references on its mailboxes.
   - Customer can now delete the unused Cloudflare zone via existing `DELETE /v1/mail-zones/:zone_id`, which already enforces `requireUndelegated` (`api/internal/modules/mailbox/zone_service.go:524-546`) so a still-delegated zone can never be deleted prematurely.

### 7. Cost Analysis

Unit rates from published provider pricing:

- **Cloudflare Full setup:** $0/month per Free zone; Email Routing inbound $0 (unlimited); Email Sending on Workers Paid ($5/month base, 3,000 free/month) at **$0.35 / 1,000 outbound emails** ([Cloudflare Email Service](https://developers.cloudflare.com/email-service/)).
- **Cloudflare Partial (CNAME) setup:** **$200/month per zone** (Business plan minimum) — and still does not support native Email Routing/Sending on external DNS ([Cloudflare Partial Setup](https://developers.cloudflare.com/dns/zone-setups/partial-setup/)).
- **Amazon SES (à-la-carte) + S3 + SNS + SQS:**
  - Verified domain identities: **$0/month** (up to 10,000 identities/region).
  - Inbound SES receiving: **$0.10 / 1,000 emails** + **$0.09 / 1,000 incoming mail chunks (256 KB each)** ([Amazon SES Pricing](https://aws.amazon.com/ses/pricing/)). An average 100 KB email = 1 chunk ($0.19 / 1,000); a 1 MB email = 4 chunks ($0.46 / 1,000).
  - Outbound SES sending: **$0.10 / 1,000 emails** + **$0.12 / GB** attachment data ([Amazon SES Pricing](https://aws.amazon.com/ses/pricing/)).
  - S3 Standard (7-day lifecycle, ~100 KB avg email): PUT $0.005/1,000, GET $0.0004/1,000, storage ~$0.023/GB-month.
  - SNS -> SQS: SNS publish $0.50/1M (~$0.0005/1,000); SQS Standard $0.40/1M (~$0.0012/1,000 for 3 API calls).
  - Data transfer from S3 to Zmail worker: **$0/GB** if API runs in the same AWS Region; **$0.09/GB** (after AWS's 100 GB/month free internet egress tier) if Zmail API runs outside AWS.

#### Illustrative Monthly Cost Comparison (100 KB average email, 1:1 inbound:outbound ratio)

| Scenario | Cloudflare Full (NS takeover) | Cloudflare Partial (CNAME) | Amazon SES Own-DNS (in-AWS API) | Amazon SES Own-DNS (non-AWS API) |
|---|---|---|---|---|
| **100 domains, 100k in + 100k out / mo** (~10 GB inbound) | $5 base + $33.95 out = **~$39/mo** | **$20,000+/mo** (unsupported) | $19 in + $10 out + ~$1 S3/SNS/SQS = **~$30/mo** | **~$30/mo** (10 GB inside 100 GB free egress) |
| **1,000 domains, 1M in + 1M out / mo** (~100 GB inbound) | $5 base + $348.95 out = **~$354/mo** | **$200,000+/mo** (unsupported) | $190 in + $100 out + ~$8 S3/SNS/SQS = **~$298/mo** | **~$298/mo** (100 GB inside free egress; +$9 per extra 100 GB) |
| **1,000 domains, 1M in + 1M out / mo, 1 MB avg** (~1 TB inbound) | **~$354/mo** (max 25 MiB) | **$200,000+/mo** | $460 in + $100 out + $120 out att. + ~$15 infra = **~$695/mo** | **~$776/mo** (+~$81 internet egress) |

**Economic takeaway:** At typical business-email sizes (~100 KB), Amazon SES own-DNS has **$0 fixed cost per customer domain** and is actually **cheaper overall than Cloudflare Full setup** once outbound volume matches or exceeds inbound volume, because SES outbound ($0.10/1,000) saves $0.25/1,000 compared to Cloudflare Email Sending ($0.35/1,000), more than offsetting SES inbound ($0.19/1,000). Heavy-attachment inbound workloads (1 MB average) cost more than Cloudflare's free inbound routing, which can be managed by retaining `MaxInboundBytes = 5 MiB` (and optional paid plan tiers for larger limits).

## Consequences

- Customers — including mainland-China ICP-filed domains hosted on Alibaba Cloud DNS and Tencent Cloud DNSPod — can onboard custom domains to Zmail without moving nameservers or disrupting websites/CDNs.
- Zmail reduces its exposure to acting as an authoritative general-purpose DNS host (`mail_zones` remains optional for customers who explicitly want Zmail-managed DNS).
- Operators enabling own-DNS onboarding must provision one AWS SES region (e.g., `ap-northeast-1` or `ap-southeast-1`), one active SES receipt rule set with a single catch-all `S3Action` + SNS topic, one SQS queue (+ DLQ), one private S3 bucket with 7-day lifecycle, and run the `mail:ses-inbound:work` worker alongside existing `mail:*:work` workers.
- Inbound mail on `external_dns_ses` domains does not perform inline SMTP 550 rejection for unknown recipients (unlike Cloudflare Email Worker); unknown addresses are dropped silently post-acceptance to prevent backscatter.
- All own-DNS tenants share one AWS SES regional account quota (10,000 identities per region) and sending reputation pool unless segmented with SES Configuration Sets / Tenant isolation; per-org bounce/complaint health pause becomes even more critical.
- Existing `maildomain/error_mappings.go` vs `mailbox/error_mappings.go` HTTP status discrepancy (`409` vs `422` for limit/not-verified, `503` vs `404` for disabled) should be reconciled against `contracts/mail/DOMAINS.md` during the contract slice.

## Implementation Slice Plan & Tests

Each slice is independently deployable and verifiable with PostgreSQL + fake AWS/DNS test doubles (never sending real mail or calling live AWS/Cloudflare APIs in tests).

### Slice 1: Schema, Domain Model & Configuration
- **Scope:**
  - Migration adding `dns_mode varchar(32) NOT NULL DEFAULT 'cloudflare_operator'` (backfilled accurately from existing `mail_zone_id` / `cloudflare_connection_id`), `inbound_transition varchar(16) NOT NULL DEFAULT 'none'`, `verification_token varchar(64) NOT NULL DEFAULT ''`, `ses_dkim_tokens jsonb NOT NULL DEFAULT '[]'`, and `ses_region varchar(32) NOT NULL DEFAULT ''` to `mail_domains`.
  - Replace unique index `idx_mail_domains_name` with partial unique index `idx_mail_domains_verified_name` (`WHERE status = 'verified'`) plus `idx_mail_domains_org_name (organization_id, name)`.
  - Update `api/database/migrations/testdata/schema.golden.sql`, `api/internal/domain/mail_domain.go` (`MailDomainDNSMode`, `MailDomainRecordPurposeVerification`), and `api/internal/infra/config/mailbox.go` (`MAILBOX_SES_OWN_DNS_ENABLED`, `MAILBOX_SES_REGION`, `MAILBOX_SES_INBOUND_BUCKET`, `MAILBOX_SES_INBOUND_PREFIX`, `MAILBOX_SES_INBOUND_QUEUE_URL`, `MAILBOX_DNS_RESOLVERS`).
- **Tests:**
  - Migration up/down + golden schema tests (`go test ./database/migrations/...`).
  - PostgreSQL repository tests (`domain_repository_test.go`): two orgs creating competing `pending` claims on `example.com` succeed; concurrent `VerifyDomain` allows exactly one winner (`idx_mail_domains_verified_name`), loser gets `ErrMailDomainTaken`; same org duplicate `pending` claim rejected; backfill preserves existing `cloudflare_managed`/`cloudflare_byo`/`cloudflare_operator` rows.
  - Config validation tests (`config/mailbox_test.go`): enabling `MAILBOX_SES_OWN_DNS_ENABLED` without region/bucket/queue fails fast at startup.

### Slice 2: SESv2 Identity Adapter & Public DNS Verifier
- **Scope:**
  - Add `SESDomainProvider` interface and `aws-sdk-go-v2/service/sesv2` adapter under `api/internal/infra/mailtransport/ses_domains.go` (`CreateDomainIdentity`, `GetDomainIdentity`, `SetMailFrom`, `DeleteDomainIdentity`).
  - Add `PublicDNSResolver` seam (`LookupTXT`, `LookupMX`, `LookupCNAME`, `LookupNS`) with bounded 5-second timeout and TXT caps.
  - Implement pure record evaluator for `external_dns_ses` (`verification`, `receiving`, Easy DKIM `CNAME`s, `zmail-bounce` MX/TXT, root SPF with merge suggestion & multi-SPF conflict detection, `_dmarc` with multi-DMARC conflict detection).
- **Tests:**
  - Unit tests (`ses_domains_test.go`, `external_dns_verifier_test.go`): exact record matrices for `send_receive` vs `send_only`; apex vs subdomain relative host calculation (`example.com`, `mail.example.com`, `a.example.com.cn`); multiple-SPF / multiple-DMARC `conflict`; foreign MX `conflict`; DNS-ready-but-SES-pending propagation state; constant-time token mismatch; lookup timeout returning `domain.provider_unavailable`.

### Slice 3: Own-DNS Onboarding Service, Security Guards & Expiry
- **Scope:**
  - Extend `ConnectMailDomain`, `CheckMailDomain`, `EnableMailDomainReceiving`, `DeleteMailDomain`, and `PreviewMailDomain` (`api/internal/modules/mailbox/domain_service.go`, `zone_service.go`) to support `dns_mode = "external_dns_ses"`.
  - Enforce ancestor/descendant cross-org ownership block, per-org pending claim cap, Stage-1 token gate when competing identity exists, `sesv2.DeleteEmailIdentity` cleanup on domain deletion, and `has_cname_conflict` + `detected_dns_provider` in `PreviewMailDomain`.
  - Extend `mail:zone:work` to poll pending `external_dns_ses` domains (10m interval, 14-day expiry) and daily-audit verified domains for DNS drift/revocation.
- **Tests:**
  - Service tests (`external_dns_domain_service_test.go`): competing org squatting race (legitimate owner with `_zmail-verify` wins and invalidates squatter); ancestor/descendant cross-org block (`org1` verifies `example.com` -> `org2` blocked from `sub.example.com` and vice versa); dangling-DNS hijack prevention (deleting domain calls `DeleteEmailIdentity`; new org gets new token and cannot verify using old SES status alone); `send_only` -> `send_receive` upgrade adds MX check without Cloudflare calls; 14-day pending expiry deletes SES identity; daily drift check regresses domain to `pending` when `_zmail-verify` or DKIM is removed.

### Slice 4: Shared Inbound Seam & `mail:ses-inbound:work` SQS/S3 Worker
- **Scope:**
  - Extract `ingestInbound` in `api/internal/modules/mailbox/service.go` and enforce `dns_mode` + `inbound_transition` provider isolation in both Cloudflare `ReceiveInbound` and SES ingestion.
  - Implement SQS + S3 consumer (`api/internal/modules/mailbox/ses_inbound_worker.go`) and operator CLI command `mail:ses-inbound:work` (`api/internal/bootstrap/operatorcommands/mail_ses_inbound.go`), plus service definition in `deploy/self-host/compose.yaml`.
  - Handle S3 bucket/prefix allowlist validation, `virusVerdict == FAIL` drop, `MaxInboundBytes` pre-download size check, multi-recipient fan-out, idempotent dedupe, and clean unknown-recipient drop (no backscatter).
- **Tests:**
  - Worker & service tests (`ses_inbound_worker_test.go`): valid single- and multi-recipient delivery stores messages + attachments + raw sources + triggers triage/events/webhooks; retry after partial multi-recipient failure is idempotent; `virusVerdict=FAIL` dropped before `GetObject`; `> 5 MiB` object dropped cleanly without DLQ thrash; mismatched bucket/prefix rejected; Cloudflare HMAC endpoint rejects `external_dns_ses` domain (`401`); SES worker rejects `cloudflare_managed` or `send_only` or `pending` domain; `inbound_transition=dual` accepts both paths.

### Slice 5: HTTP Routes, Migration Endpoint & OpenAPI Contract
- **Scope:**
  - Update `contracts/mail/DOMAINS.md`, `contracts/openapi.yaml`, and regenerate `web/src/http/generated/openapi.ts` and `admin/src/http/generated/openapi.ts`.
  - Extend `POST /v1/mail-domains` with optional `dns_mode`, `POST /v1/mail-domain-previews` with `has_cname_conflict` + `detected_dns_provider` + `existing_spf`, and add `POST /v1/mail-domains/:domain_id/migrate-to-external-dns` (and `.../complete-migration`) for Cloudflare-to-own-DNS cutover.
  - Reconcile `api/internal/modules/maildomain/error_mappings.go` with `contracts/mail/DOMAINS.md`.
- **Tests:**
  - Handler & contract tests (`maildomain/handler_test.go`, `mailbox/handler_test.go`), `cd api && make route-catalog-check`, `make contract-check`, and `make governance`.

### Slice 6: Web BFF, Console UI & Acceptance Runbook
- **Scope:**
  - Update Web BFF routes/mock store (`web/src/features/mailbox/server/domain-route.ts`, `mock-domain-store.ts`) and UI (`connect-domain-form.tsx`, `domain-card.tsx`, `domain-records.tsx`) to offer "Keep your own DNS" mode, display copyable relative Host (`RR`) + FQDN values, show merged SPF helper, warn on apex CNAME conflict, and auto-open provider guides (Alibaba Cloud DNS, Tencent Cloud DNSPod with explicit **Default** resolution line callout, Huawei Cloud, GoDaddy, Namecheap, Cloudflare).
  - Add guided "Move DNS out of Zmail" flow on active `cloudflare_managed` domains.
  - Add operator setup & acceptance runbook `docs/runbooks/own-dns-domain-acceptance.md` (Terraform/CloudFormation snippet for SES rule set + S3 + SNS + SQS, plus end-to-end verification on Alibaba Cloud DNS / DNSPod and Gmail `spf=pass dkim=pass dmarc=pass` check).
- **Tests:**
  - Vitest BFF & UI tests (`web/src/test/mail-domains-ui.test.tsx`, `mailbox-route.test.ts`): mode selection, relative host rendering for apex & subdomain, DNSPod/Alibaba auto-detected guide & Default-line warning, apex CNAME warning, merged SPF display, migration state banner, `pnpm type-check`, `pnpm lint`, `pnpm build`.

## References

- **Repository files:**
  - [contracts/mail/DOMAINS.md](../../../contracts/mail/DOMAINS.md) — Custom domains, managed zones, DNS editor, and BYO Cloudflare HTTP contract
  - [contracts/mail/DELIVERY.md](../../../contracts/mail/DELIVERY.md) — Inbound delivery and event contract
  - [contracts/mail/TRIAGE_AND_AGENTS.md](../../../contracts/mail/TRIAGE_AND_AGENTS.md) — Inbound verdict storage note
  - [docs/plans/cloudflare-self-serve-domains.plan.md](../../../docs/plans/cloudflare-self-serve-domains.plan.md) — Managed Cloudflare zones implementation plan
  - [docs/plans/mail-domains.md](../../../docs/plans/mail-domains.md) — Original operator-zone custom domains plan
  - [docs/plans/organization-cloudflare.md](../../../docs/plans/organization-cloudflare.md) — Organization BYO Cloudflare connection design
  - [docs/runbooks/self-serve-domain-acceptance.md](../../../docs/runbooks/self-serve-domain-acceptance.md) — Self-serve Cloudflare acceptance runbook
  - [deploy/cloudflare/email-worker/worker.js](../../../deploy/cloudflare/email-worker/worker.js) — Cloudflare Email Worker HMAC forwarding and bounce mapping
  - [deploy/self-host/compose.yaml](../../../deploy/self-host/compose.yaml) — Existing `mail-zone-worker` and operator worker layout
  - `api/internal/modules/mailbox/domain_service.go`, `zone_service.go`, `dns_record_service.go`, `cloudflare_connection.go`, `service.go`, `mime.go`, `delivery_event.go`
  - `api/internal/infra/mailtransport/cloudflare.go`, `cloudflare_domains.go`, `transport.go`
  - `api/database/migrations/2026_11_17_150000_create_mail_domains.go`, `2026_11_19_100000_create_mail_zones.go`, `2026_12_02_090000_mail_cloudflare.go`
  - `web/src/features/mailbox/components/domains/connect-domain-form.tsx`, `domain-card.tsx`, `domain-records.tsx`, `mail-zone-nameservers.tsx`
- **External documentation:**
  - [Cloudflare DNS: Partial (CNAME) Setup](https://developers.cloudflare.com/dns/zone-setups/partial-setup/)
  - [Cloudflare Email Routing Documentation](https://developers.cloudflare.com/email-routing/)
  - [Cloudflare Email Service Documentation](https://developers.cloudflare.com/email-service/)
  - [Cloudflare China Network Documentation](https://developers.cloudflare.com/china-network/)
  - [Amazon SES Email Receiving Developer Guide](https://docs.aws.amazon.com/ses/latest/dg/receiving-email.html)
  - [Amazon SES Email Receiving Concepts & Region Rules](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-concepts.html)
  - [Amazon SES Publishing an MX Record](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-mx-record.html)
  - [Amazon SES Receipt Rules](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-receipt-rules.html)
  - [Amazon SES S3 Action](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-action-s3.html)
  - [Amazon SES Lambda Action (`RequestResponse` / `STOP_RULE_SET`)](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-action-lambda.html)
  - [Amazon SES Receipt Notification Contents (Verdicts & Action JSON)](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-notifications-contents.html)
  - [Amazon SES Easy DKIM](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dkim-easy.html)
  - [Amazon SES Custom MAIL FROM Domain](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html)
  - [Amazon SES Endpoints and Quotas (AWS General Reference)](https://docs.aws.amazon.com/general/latest/gr/ses.html)
  - [Amazon SES Service Quotas](https://docs.aws.amazon.com/ses/latest/dg/quotas.html)
  - [Amazon SES Pricing](https://aws.amazon.com/ses/pricing/)
  - [Amazon SNS Signature Verification](https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html)
  - [Alibaba Cloud DNS: Add a DNS Record (TXT limits)](https://www.alibabacloud.com/help/en/dns/add-a-dns-record)
  - [Alibaba Cloud DNS: Conflict Rules for Different Types of DNS Records](https://www.alibabacloud.com/help/en/dns/conflict-rules-for-different-types-of-dns-records)
  - [Alibaba Cloud DNS: Intelligent DNS Resolution (Default Line)](https://www.alibabacloud.com/help/en/dns/intelligent-dns-resolution)
  - [Alibaba Cloud ICP Filing Documentation](https://www.alibabacloud.com/help/en/icp-filing/)
  - [Tencent Cloud DNSPod: Record Conflict Rules](https://www.tencentcloud.com/document/product/1427/56173)
  - [Tencent Cloud DNSPod: Split Zones (Default Line Requirement)](https://www.tencentcloud.com/document/product/1427/56176)
  - [RFC 7208: Sender Policy Framework (SPF)](https://datatracker.ietf.org/doc/html/rfc7208)
  - [RFC 7489: DMARC](https://datatracker.ietf.org/doc/html/rfc7489)
