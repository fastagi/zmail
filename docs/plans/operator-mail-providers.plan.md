# Operator Mail Provider Status and Test Sends

## Scope and Acceptance

Operators can choose `ses`, `cloudflare_then_ses`, or `round_robin` for an organization, but the
console cannot tell whether the instance has Amazon SES (or Cloudflare) credentials, and nothing
proves a provider can deliver before real mail depends on it. A misconfigured provider is found only
when member mail fails.

This change adds a read-only provider status and an operator test send to the Admin Console:

- The operator sees which outbound providers the instance configured, which one is the default
  transport, the sending domain, and the non-secret SES settings (region, endpoint host,
  configuration set, whether SNS delivery events are wired).
- The operator sends one plain-text test message through a chosen provider to one address and sees
  the provider message ID or the provider's stable rejection code.
- The organization outbound-provider control warns when the chosen policy cannot send because a
  provider it depends on is not configured. It mirrors the API's routing: `cloudflare` and
  `cloudflare_then_ses` start with the default transport (`MAILBOX_PROVIDER`, SES only as fallback),
  `ses` needs SES, and `round_robin` needs either. Domains bound to their own Cloudflare account are
  unaffected.

Non-goals: storing provider credentials in the database or editing them from the console (they stay
environment configuration), per-organization AWS accounts, SES identity management, and changes to
member, broadcast, or transactional sends.

Success signal: with `MAILBOX_PROVIDER=ses` and valid credentials, an operator reaches a verified
inbox from the Admin Console; with missing credentials the page says SES is not configured and the
test send is refused without a network call.

## Actors, Ownership, and Contract

The only actor is a platform operator with `operator:manage`. The mailbox module owns provider
status and the test send because it owns outbound transports; the operator starter mounts the
surface only when the mailbox starter is selected, like mail metrics. Admin owns the page.

`contracts/OPERATORS.md` gains a "Mail Providers" section and OpenAPI gains two operations:

| Operation | Method and path | Success |
|---|---|---|
| Provider status | `GET /v1/operator/mail-providers` | `200 mail provider status` |
| Test send | `POST /v1/operator/mail-providers/test-sends` | `200 mail provider test send` |
| SES account status | `GET /v1/operator/mail-providers/ses-account` | `200 ses account status` |

- Status is `{ default_provider, sending_domain, providers: [cloudflare, ses] }`. Each provider is
  `{ provider, configured, default }`; SES adds `region`, `endpoint_host`, `configuration_set`, and
  `sns_events_configured`. Access keys, secrets, session tokens, and Cloudflare tokens are never
  returned.
- Test send takes `{ provider: "cloudflare" | "ses", to, from? }`. `from` defaults to
  `noreply@<sending domain>`; both are single addresses. Invalid input is
  `422 COMMON.VALIDATION_FAILED`, a non-object body `400 COMMON.INVALID_INPUT`.
- A provider that is not configured answers `409 MAILBOX.PROVIDER_NOT_CONFIGURED` without a network
  call. Otherwise the answer is `200 { provider, from, to, outcome, message_id, provider_code,
  provider_status, sent_at }`: `outcome` is `accepted` (with the provider message ID), `rejected`
  (the provider answered with a refusal; `provider_code` is the transport's sanitized code such as
  `ses.message_rejected` and `provider_status` its HTTP status), or `unavailable` (timeout or an
  unreadable answer, so delivery is unknown). The result is data for the operator, not an API error.
- Test sends are limited to 5 per operator per minute (`429 COMMON.RATE_LIMITED`, `Retry-After`).
- Unsafe requests keep the existing exact `Origin` and `X-CSRF-Token` checks.
- SES account status calls SESv2 `GetAccount` (10 second limit) only when SES is configured
  (otherwise `409 MAILBOX.PROVIDER_NOT_CONFIGURED`) and answers `200 { region, outcome, provider_code,
  provider_status, account, checked_at }`: `outcome` `ok` with `account` `{ production_access_enabled,
  sending_enabled, enforcement_status, send_quota }`, or `rejected` / `unavailable` with `account`
  null, matching the test-send design. Contact details and other account fields are dropped.

## Flow and State

1. Status reads typed configuration only; it calls no provider and touches no table.
2. A test send validates input, takes the operator's rate-limit unit, builds the provider's transport
   from configuration, and sends one message whose subject and body say it is a Zmail provider test.
3. The handler answers with the test send result above.
4. The audit middleware records the request; the handler adds action `test_send`, resource
   `mail_providers`, target the provider, and metadata `{ provider, outcome, provider_code }`. Email
   addresses are not audit metadata.

No table, migration, job, event, or secret is added. Test sends do not enter the outbound log,
quotas, or suppression list, because they belong to no organization or mailbox.

## Verification

API handler tests with transport doubles cover status masking, the default flag for each
`MAILBOX_PROVIDER`, validation, not-configured refusal without a send, success, provider rejection
mapping, unknown failure mapping, rate limiting, and the audit change. Route catalog, OpenAPI
clients, and operator contract checks are regenerated. Admin Vitest covers the page states and the
form, plus the policy warning. A local run with SES credentials proves delivery end to end.

## Follow-up: SES Delivery Events (SNS)

The SES card guides wiring SES events through Amazon SNS and shows the events the instance stored.

- `GET /v1/operator/mail-providers` adds `sns_callback_path` (`/v1/mail-delivery-events/ses`) and
  `sns_callback_url` (`APP_URL`, the API's public origin, joined with the path; omitted when
  `APP_URL` is not an absolute http(s) URL). Configuration only; no new secret is returned.
- `GET /v1/operator/mail-providers/ses-events` (`operator:manage`, `private, no-store`) returns
  `{ limit: 20, last_received_at, events }`. It reads the existing `mail_message_events` and
  `transactional_message_events` rows whose `provider_event_id` has the `ses:` prefix the SNS
  ingestion writes, joined to their message for the SES message ID. Each table is walked newest
  first by primary key and cut at 20. Recipients and content are never selected.
- Not shown, because nothing stores them without a migration: notifications that matched no
  message, subscription confirmations, and refused (bad signature or topic) calls. So
  `last_received_at` is the newest stored event, not the newest SNS call.
- Admin: `ses-events-panel.tsx` renders the setup checklist (copyable callback URL and variables)
  while `sns_events_configured` is false and the recent-events table once it is true.
## Follow-up: SES Sender Identity Check

A test send through SES fails with `ses.message_rejected` when the From address has no verified
identity, which wastes a send and leaves the fix unclear. `POST
/v1/operator/mail-providers/ses-identity-checks` (`operator:manage`, `Origin` and CSRF, 5 per
operator per minute, separate from test sends) takes `{ address? }` (default
`noreply@<sending domain>`) and reads, with SESv2 `GetEmailIdentity` in the configured region, the
address identity, then the domain and its parents up to the registrable domain. It is a `POST`
because it calls the provider and is rate limited, and so the address stays out of URLs and access
logs. It answers whether SES can send plus identity, verification, DKIM, and MAIL FROM checks with
stable codes and the public DNS records to publish (Easy DKIM CNAMEs, MAIL FROM MX and SPF). A
missing identity is a result; a refused lookup is outcome `rejected` with the sanitized code; SES
without credentials is `409 MAILBOX.PROVIDER_NOT_CONFIGURED` before any network call. It changes
nothing in SES, adds no table, and is audited as `identity_check` without the address. The Admin
test send card shows a "Check sender" control for the SES provider that renders each check with its
fix. Verification: transport tests against `httptest`, handler tests with an identity reader double,
and Admin Vitest.
