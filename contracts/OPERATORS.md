# Platform Operator Contracts

The optional `operator` starter lets platform operators run the deployment from the static Admin
Console. It depends on the default `user` and `audit` starters and is selected with
`OPTIONAL_STARTERS=operator`. When it is not selected, no `/v1/operator` route and no `operator:*`
command exists.

Implementation plans: [`admin-operator-console.md`](../docs/plans/admin-operator-console.md),
[`admin-operator-starters.md`](../docs/plans/admin-operator-starters.md),
[`admin-mail-operations.plan.md`](../docs/plans/admin-mail-operations.plan.md), and
[`admin-mail-content.plan.md`](../docs/plans/admin-mail-content.plan.md).

## Operators

A platform operator is a user with a current operator grant. Grants are created and removed only
from the CLI on a host with database access:

```bash
fastbuild operator:grant <email> [--scope=full|mail-metrics][,mail-content]
fastbuild operator:revoke <email>
fastbuild operator:list
```

A grant has one scope, which decides its capabilities:

| Scope | Capabilities | Allows |
|---|---|---|
| `full` (default) | `operator:manage`, `mail_metrics:read` | Every operator route except reading bodies |
| `mail_metrics` | `mail_metrics:read` | Sign-in, [Mail Metrics](#mail-metrics), and the read-only [Organizations](#organizations) routes |

The content add-on (`,mail-content`, e.g. `--scope=mail-metrics,mail-content`) adds
`mail_content:read` to either scope: reading organization broadcast bodies and the
[content access records](#broadcast-content). No scope includes it, `full` included, so reading a
body always needs an explicit grant by the owner.

A grant command sets the whole grant: granting `--scope=mail-metrics` to a grant that has content
removes content. Granting the same scope and add-on twice, or revoking twice, is a no-op; any other
grant changes the grant. Each change writes an audit record with the system as actor, the
account's user ID as target, and the resulting `scope` and `mail_content` in its metadata.
`operator:list` shows SCOPE and CONTENT columns. Deleting an account removes its grant. A grant is not an organization role and not a
permission key: organization owners and admins receive no capability from their role.

## Browser Session

The Admin Console has no server runtime, so the Go API issues the operator session directly to the
Admin origin. The console enables sign-in when built with `VITE_OPTIONAL_FEATURES=operator`. Deployments must route the Admin origin's `/api/*` prefix to the Go API on the same
origin so the cookie is first-party.

| Rule | Value |
|---|---|
| Cookie name | `OPERATOR_SESSION_COOKIE_NAME`; default `__Host-fastbuild_operator` in production, `fastbuild_operator` otherwise |
| Cookie attributes | HttpOnly, `Secure` in production or whenever every allowed origin is `https`, `SameSite=Strict`, `Path=/`, no `Domain`, `Max-Age` = session lifetime |
| Credential | The opaque authentication session from the `user` starter, issued with the `operator` audience; never returned in a response body |
| Session lifetime | The existing absolute and idle session limits |
| Unsafe methods | Require `Origin` exactly equal to one of `OPERATOR_ALLOWED_ORIGINS` and header `X-CSRF-Token` |
| Safe methods | `Origin` may be absent (same-origin reads); when present it must equal one of `OPERATOR_ALLOWED_ORIGINS`, so an origin trusted only by `CORS_ALLOW_ORIGINS` cannot read operator responses |
| CSRF token | Returned by sign-in and `GET /v1/operator/session`; bound to one session |
| Caching | Every `/v1/operator` response sends `Cache-Control: private, no-store` |

Each protected request re-checks the session, the account status, and the operator grant against
current persistence, so disabling an account or revoking a grant takes effect on the next request.
Unsafe operator requests are recorded by the audit middleware with the operator as actor.

### Endpoints

| Operation | Method and path | Request | Success |
|---|---|---|---|
| Sign in | `POST /v1/operator/session` | `Origin`; `{ identifier, password }` | `200 { operator, csrf_token, capabilities }`, sets the cookie |
| Current operator | `GET /v1/operator/session` | Cookie | `200 { operator, csrf_token, capabilities }` |
| Sign out | `DELETE /v1/operator/session` | Cookie, `Origin`, `X-CSRF-Token` | `204`, expires the cookie |

`operator` is `{ id, username, email, nickname }`; `capabilities` lists the grant's capabilities
from the table above. `identifier` is a username or email of at most
100 characters; `password` is at most 128 characters.

Sign-in checks the operator grant after verifying credentials and before creating a session, so a
non-operator never receives a session. It shares the public login per-IP and per-account quotas.
The session is marked with the `operator` audience, and the operator routes accept only such
sessions: a credential from the public `POST /v1/login` is rejected with `401 AUTH.UNAUTHORIZED`
even when its account holds an operator grant.
Unknown, wrong, and disabled accounts all return `AUTH.INVALID_CREDENTIALS`.

Sign-out without a cookie, or with an already revoked session, returns `204` and expires the cookie.

### Errors

| Condition | HTTP | `error_code` |
|---|---:|---|
| Malformed body | 400 | `COMMON.INVALID_INPUT` |
| Field violation | 422 | `COMMON.VALIDATION_FAILED` |
| Missing, unknown, expired, or revoked session, or one not issued by operator sign-in | 401 | `AUTH.UNAUTHORIZED` |
| Wrong credentials, unknown or disabled account at sign-in | 401 | `AUTH.INVALID_CREDENTIALS` |
| Session whose account was later disabled | 403 | `AUTH.ACCOUNT_DISABLED` |
| Caller has no operator grant | 403 | `OPERATOR.FORBIDDEN` |
| Caller's grant does not include the route's capability | 403 | `OPERATOR.CAPABILITY_REQUIRED` |
| `Origin` missing on an unsafe method, or present on any method and not allowed by the operator starter | 403 | `OPERATOR.ORIGIN_REJECTED` |
| `Origin` outside both `CORS_ALLOW_ORIGINS` and `OPERATOR_ALLOWED_ORIGINS` | 403 | none: the kernel CORS policy rejects it before routing |
| `X-CSRF-Token` missing or not bound to this session | 403 | `OPERATOR.CSRF_REJECTED` |
| Target account holds an operator grant | 409 | `OPERATOR.TARGET_PROTECTED` |
| Message is not an outbound organization broadcast message ([Broadcast Content](#broadcast-content)) | 403 | `OPERATOR.CONTENT_NOT_ELIGIBLE` |
| Sign-in quota exceeded | 429 | `COMMON.RATE_LIMITED` |
| Persistence unavailable | 503 | `COMMON.SERVICE_UNAVAILABLE` |

On `401` or `OPERATOR.FORBIDDEN` the Admin Console returns to sign-in. On
`OPERATOR.CAPABILITY_REQUIRED` it stays signed in and shows the view as not permitted. On
`OPERATOR.CSRF_REJECTED` it refetches `GET /v1/operator/session` once and retries.

## Users

All routes require an operator session with `operator:manage`; unsafe methods also require `Origin`
and `X-CSRF-Token`. Unless a section says otherwise, every operator route below needs
`operator:manage`.

| Operation | Method and path | Success |
|---|---|---|
| List users | `GET /v1/operator/users?q=&status=&page=&per_page=` | `200` paginated `managed user` list |
| Get user | `GET /v1/operator/users/:id` | `200 managed user` |
| Disable | `POST /v1/operator/users/:id/disable` | `200 managed user` |
| Enable | `POST /v1/operator/users/:id/enable` | `200 managed user` |
| End sessions | `POST /v1/operator/users/:id/sessions/revoke` | `204` |

A managed user is `{ id, username, email, nickname, status, is_operator, created_at, last_login }`,
where `status` is `active` or `disabled` and `last_login` may be `null`. Password hashes, phone, bio,
and avatar are never returned.

- `q` (at most 100 characters) matches username or email case-insensitively as a literal substring;
  `%` and `_` are not wildcards. `status` is `active`, `disabled`, or `all` (default).
  `per_page` is 1–100 (default 15); out-of-range paging values fall back to the default or the
  maximum. Results are ordered by descending ID. An invalid `status` returns
  `400 COMMON.INVALID_INPUT`.
- Disabling revokes all of the account's sessions in the same transaction, so every existing
  credential fails on its next API call with `401 AUTH.UNAUTHORIZED`, and new logins fail with
  `AUTH.INVALID_CREDENTIALS`. While disabled, the account's API keys are also rejected with
  `403 AUTH.ACCOUNT_DISABLED`. Enabling does not restore sessions, though existing unrevoked API
  keys resume working once the account is active again. Repeating either command returns
  the current account unchanged.
- Ending sessions revokes every active session without changing status.
- Accounts that hold an operator grant, including the caller's own, cannot be disabled, enabled, or
  signed out here: `409 OPERATOR.TARGET_PROTECTED`. Change operators from the CLI.
- An unknown account returns `404 USER.NOT_FOUND`; an ID of `0` returns `400 COMMON.INVALID_INPUT`,
  and a non-numeric ID matches no route (`404 COMMON.NOT_FOUND`).

## Audit Logs

`GET /v1/operator/audit-logs` returns platform-wide audit history in the audit entry shape defined
by [`AUDIT.md`](AUDIT.md), newest first (`created_at` then `id`, descending), in keyset pages
([Cursor pages](README.md#cursor-pages)).

| Query | Rule |
|---|---|
| `from`, `to` | RFC 3339 instants; `from` inclusive, `to` exclusive. `to` defaults to now, `from` to 30 days before `to`. The range must be ordered and at most 92 days |
| `user_id` | Positive user ID of the recorded user |
| `action`, `resource`, `method`, `request_id`, `status_code` | Exact matches with the same bounds as `AUDIT.md` |
| `cursor`, `per_page` | `cursor` from the previous page's `meta.next_cursor`, absent or empty for the newest page; `per_page` 1–100, default 15 |
| `page` | Removed in v0.24.0; rejected with `400 COMMON.INVALID_INPUT` |

Invalid values and ranges return `400 COMMON.INVALID_INPUT`. The endpoint reads only; operators
cannot modify or delete audit records.

## App Settings

Registered only when the `setting` starter is also selected; otherwise these paths return `404`.
Behavior, validation, `If-Match` preconditions, `ETag`s, and errors are exactly the app-scope rules of
[`SETTINGS.md`](SETTINGS.md); the setting starter serves them and the operator starter only
authorizes.

| Operation | Method and path | Request | Success |
|---|---|---|---|
| List app settings | `GET /v1/operator/settings` | — | `200` effective app settings, including non-public keys |
| Set override | `PATCH /v1/operator/settings/:key` | `If-Match: "setting-v{n}"`, `{ "value": … }` | `200` setting + `ETag` |
| Reset override | `DELETE /v1/operator/settings/:key` | `If-Match: "setting-v{n}"` | `204` + `ETag` |

Each change produces one audit record with the operator as actor; the setting starter adds the
setting's business change to that record.

## Organizations

Registered only when the `organization` starter is also selected; otherwise these paths return
`404`. An operator is not an organization member: these routes apply no membership check and never
set organization context. They are read-only and need `mail_metrics:read` (which every `full` grant
has), so the mail metrics views can open an organization's member list.

| Operation | Method and path | Success |
|---|---|---|
| List organizations | `GET /v1/operator/organizations?q=&page=&per_page=` | `200` paginated `operator organization` list |
| Get organization | `GET /v1/operator/organizations/:id` | `200 operator organization` |
| List members | `GET /v1/operator/organizations/:id/members?page=&per_page=` | `200` paginated `operator member` list |

An operator organization is `{ id, name, slug, created_by, member_count, suspended_at,
suspension_reason, daily_send_limit, outbound_provider_policy, created_at, updated_at }`.
`suspended_at` is `null` unless the organization is suspended, `suspension_reason` is `""` unless it
is, `daily_send_limit` is `null` unless an operator set one, and `outbound_provider_policy` is
`cloudflare` (default), `ses`, `cloudflare_then_ses`, or `round_robin`.
An operator member is `{ id, user_id, username, nickname, email, role, joined_at }`, where `id` is
the membership ID and `role` is `owner`, `admin`, or `member`. Memberships of deleted accounts are
excluded from both the list and `member_count`.

- `q` (at most 100 characters) matches name or slug case-insensitively as a literal substring; `%`
  and `_` are not wildcards. Organizations are ordered by descending ID, members by ascending user
  ID. `per_page` is 1–100 (default 15). Invalid values return `400 COMMON.INVALID_INPUT`.
- An unknown organization returns `404 ORGANIZATION.NOT_FOUND`. Operator scope is global, so this
  discloses only that the ID does not exist.

### Organization Controls

These routes need `operator:manage`; unsafe methods also require `Origin` and `X-CSRF-Token`. Each
answers `200 operator organization` after the change and records one audit entry (`action`
`suspend`, `restore`, `set_send_limit`, or `set_outbound_provider`, `resource` `organizations`) with
the before and after values.

| Operation | Method and path | Request |
|---|---|---|
| Suspend | `POST /v1/operator/organizations/:id/suspend` | `{ "reason": "…" }` |
| Restore | `POST /v1/operator/organizations/:id/restore` | — |
| Set send limit | `PUT /v1/operator/organizations/:id/send-limit` | `{ "daily_send_limit": 5000 }` or `null` |
| Set outbound provider | `PUT /v1/operator/organizations/:id/outbound-provider` | `{ "outbound_provider_policy": "cloudflare" \| "ses" \| "cloudflare_then_ses" \| "round_robin" }` |

- A suspended organization answers every request that names it in `Organization-Id`, browser
  session or API key, with `403 ORGANIZATION.SUSPENDED`. Nothing more is sent for it: broadcasts
  pause at the send limit, waiting messages keep waiting, and transactional mail is not sent.
  Inbound mail is still received. Restoring lifts all of this; it changes nothing else.
- `reason` is required: 1 to 500 characters after trimming, without control characters, otherwise
  `422 COMMON.VALIDATION_FAILED`. Suspending a suspended organization replaces the reason and keeps
  the first `suspended_at`. Restoring an active organization changes nothing.
- `daily_send_limit` is required and is `null` or an integer from 1 to 1000000, otherwise
  `422 COMMON.VALIDATION_FAILED`; a body that is not a JSON object is `400 COMMON.INVALID_INPUT`.
  A limit replaces the instance limit of every send lane (personal, broadcast, transactional) and
  the new-organization cap; `null` returns the organization to them.
- `outbound_provider_policy` is required. An unknown value returns `422 COMMON.VALIDATION_FAILED`.
  `cloudflare` uses the default transport or the domain's bound Cloudflare account. `ses` selects
  Amazon SES. `cloudflare_then_ses` tries Cloudflare first and falls back on quota/rate-limit or `5xx`
  responses.
- `round_robin` alternates the first attempt between Cloudflare and Amazon SES per organization.
  The rotation begins with Cloudflare and is shared by the API and mail workers. A send uses one
  configured provider if only one is available. A quota/rate-limit rejection, `5xx`, `401`, or a
  local unconfigured transport can advance the same send to the next provider once. A content or
  recipient rejection, bounce, suppression, or unknown delivery outcome ends the attempt. The
  outbound log records the provider that handled the send.
- An unknown organization returns `404 ORGANIZATION.NOT_FOUND`.

## Mail Providers

Registered only when the `mailbox` starter is selected; every route needs `operator:manage`, and the
`POST` routes also require `Origin` and `X-CSRF-Token`. Provider credentials stay environment
configuration (`MAILBOX_CLOUDFLARE_*`, `MAILBOX_SES_*`); these routes never return or change them.

| Operation | Method and path | Success |
|---|---|---|
| Provider status | `GET /v1/operator/mail-providers` | `200 mail provider status` |
| SES account status | `GET /v1/operator/mail-providers/ses-account` | `200 ses account status` |
| Recent SES delivery events | `GET /v1/operator/mail-providers/ses-events` | `200 SES delivery events` |
| SES identity check | `POST /v1/operator/mail-providers/ses-identity-checks` | `200 SES identity check` |
| Test send | `POST /v1/operator/mail-providers/test-sends` | `200 mail provider test send` |

Mail provider status is `{ default_provider, sending_domain, providers }`. `default_provider` is the
resolved `MAILBOX_PROVIDER` (`cloudflare`, `ses`, `log`, or `""`), `sending_domain` the resolved
`MAILBOX_DOMAIN`. `providers` lists `cloudflare` then `ses`, each `{ provider, configured, default }`;
`configured` is true when the provider's credentials are set. The `ses` entry adds `region`,
`endpoint_host` (host and port only), `configuration_set`, and `sns_events_configured`. Access keys,
secrets, session tokens, API tokens, and the SNS topic ARN are never returned. The read calls no
provider. The `ses` entry also carries `sns_callback_path` (`/v1/mail-delivery-events/ses`, the
route Amazon SNS posts SES events to) and `sns_callback_url`, which is `APP_URL` joined with that
path and is omitted when `APP_URL` is not an absolute http(s) URL without credentials, query, or
fragment; the operator then prepends the API's public origin to the path.

SES delivery events are `{ limit, last_received_at, events }`: at most `limit` (20) SES events that
arrived through SNS and matched a stored mailbox or transactional message, newest stored first.
Each event is `{ message_kind, type, detail, provider_message_id, occurred_at, received_at }`:
`message_kind` is `mailbox` or `transactional`; `type` is the stored delivery event (`bounced` a
permanent bounce, `deferred` a transient bounce or delivery delay, `failed` an undetermined bounce,
`complained`, `delivered`, `rejected`, or `accepted`); `detail` holds only the provider's
machine-readable tokens; `provider_message_id` is the SES message ID; `occurred_at` is SES's event
time and `received_at` when the instance stored it. `last_received_at` is the newest `received_at`,
or `null` when none is stored. Recipient addresses and message content are never returned.
Notifications that matched no message, subscription confirmations, and rejected (unsigned or
foreign-topic) calls are not stored, so they are not listed.

The test send takes `{ provider, to, from? }`: `provider` is `cloudflare` or `ses`; `to` and `from`
are each one bare address of at most 254 characters, and `from` defaults to
`noreply@<sending_domain>`. It sends one plain-text message and answers
`{ provider, from, to, outcome, message_id, provider_code, provider_status, sent_at }`:

- `accepted`: the provider took the message; `message_id` is its ID.
- `rejected`: the provider answered with a refusal; `provider_code` is the sanitized transport code
  (for example `ses.message_rejected`) and `provider_status` its HTTP status.
- `unavailable`: no readable answer (timeout, network failure), so delivery is unknown.

- A body that is not a JSON object returns `400 COMMON.INVALID_INPUT`; a missing or invalid field
  returns `422 COMMON.VALIDATION_FAILED`.
- A provider without credentials returns `409 MAILBOX.PROVIDER_NOT_CONFIGURED` without a network call.
- Each operator may send 5 test messages per minute; more return `429 COMMON.RATE_LIMITED` with
  `Retry-After`.
- Each test send records one audit entry (`action` `test_send`, `resource` `mail_providers`, target
  the provider) with metadata `{ provider, outcome, provider_code }`; addresses are not recorded.
- Test sends belong to no organization: they do not enter the outbound log, send quotas, or the
  suppression list.

### Amazon SES Account Status

`GET /v1/operator/mail-providers/ses-account` calls SESv2 `GetAccount` (`GET /v2/email/account`,
SigV4 for service `ses`) with the instance SES credentials, region, and `MAILBOX_SES_ENDPOINT`
override, within 10 seconds. It answers `{ region, outcome, provider_code, provider_status,
account, checked_at }`, where `account` is `{ production_access_enabled, sending_enabled,
enforcement_status, send_quota: { max_24_hour_send, max_send_rate, sent_last_24_hours } }`:

- `ok`: SES answered; `account` is set. `production_access_enabled` false means the account is in
  the SES sandbox (mail reaches only verified identities); `sending_enabled` false means SES paused
  sending for the account in this region; `max_24_hour_send` `-1` means unlimited.
- `rejected`: SES answered with a refusal, such as missing `ses:GetAccount` permission;
  `provider_code` is the sanitized transport code (for example `ses.access_denied_exception`),
  `provider_status` its HTTP status, and `account` null.
- `unavailable`: no readable answer (timeout, network failure); `account` is null.

- SES without credentials returns `409 MAILBOX.PROVIDER_NOT_CONFIGURED` without a network call.
- Contact details, suppression attributes, and other account details SES returns are dropped. The
  read is not rate limited or audited and is never cached (`Cache-Control: private, no-store`).
### SES Identity Check

The SES identity check tells the operator, before a test send, whether Amazon SES will send from one
address and what to fix. It takes `{ address? }`, one bare address of at most 254 characters that
defaults to `noreply@<sending_domain>`; it is a `POST` so the address stays out of URLs and access
logs. In the configured `MAILBOX_SES_REGION` it reads the SESv2 email identity for the address, then
the domain identity for its domain and, when that is missing, each parent domain up to the
registrable domain (SES sends from a subdomain of a verified domain). It answers
`{ address, domain, region, outcome, provider_code, provider_status, sendable, identity,
identity_type, checks, checked_at }`:

- `outcome` is `checked` when SES answered every lookup, `rejected` when SES refused one
  (`provider_code` such as `ses.access_denied_exception` when the credentials lack
  `ses:GetEmailIdentity`, `provider_status` its HTTP status), or `unavailable` without a readable
  answer. Only `checked` carries checks.
- `sendable` is true when a verified email identity or a verified domain identity covers the address.
  `identity` and `identity_type` (`email_address`, `domain`, or `""`) name the identity the
  verification check describes. A missing identity is a result, never `404`.
- `checks` holds at most four `{ check, status, code, identity, records }` items in the order
  `identity`, `verification`, `dkim`, `mail_from`; `status` is `pass`, `info`, `warn`, or `fail`.
  - `identity`: `email_identity_found`, `domain_identity_found`, `parent_domain_identity_found`, or
    `identity_missing` (then `identity` is the domain to verify and no other check follows).
  - `verification`: `verified`, `email_verification_pending`, `domain_verification_pending`,
    `verification_temporary_failure`, `verification_failed`, or `verification_not_started`.
  - `dkim` describes the domain identity: `dkim_signing`, `dkim_signing_disabled`, `dkim_pending`,
    `dkim_failed`, `dkim_not_started`, or `dkim_no_domain_identity` when only the address is
    verified (then no `mail_from` check follows).
  - `mail_from`: `mail_from_verified`, `mail_from_pending`, `mail_from_failed` (`fail` when the
    identity rejects mail on an MX failure, otherwise `warn`), or `mail_from_default` (`info`: SES
    uses its own MAIL FROM domain).
- `records` lists public DNS records to publish for a pending, failed, or unstarted DKIM check (the
  Easy DKIM `CNAME` records `<token>._domainkey.<domain>` → `<token>.dkim.amazonses.com`) and for a
  pending or failed MAIL FROM check (`MX` `10 feedback-smtp.<region>.amazonses.com` and `TXT`
  `v=spf1 include:amazonses.com ~all`); otherwise it is empty. Bring-your-own DKIM keys get no
  records. No credential, policy, or tag is returned.
- Validation, `409 MAILBOX.PROVIDER_NOT_CONFIGURED` (SES without credentials, no network call), and
  `429 COMMON.RATE_LIMITED` (5 checks per operator per minute, separate from test sends) behave as
  for the test send. Each check records one audit entry (`action` `identity_check`, `resource`
  `mail_providers`, target `ses`) with metadata `{ provider, outcome, sendable, identity_type,
  provider_code }`; the address is not recorded. The check changes nothing in SES.

## Mail Metrics

Operators with `mail_metrics:read` or `operator:manage` can list HTTP anomalies at
`GET /v1/operator/http-anomalies` and public mailbox delivery and abuse counts at
`GET /v1/operator/public-mailboxes`. Freezing or unfreezing a public mailbox requires
`operator:manage`, an allowed origin, and the session CSRF token. Use `POST` to the
corresponding `/v1/operator/public-mailboxes/{mailbox_id}/freeze` or `/unfreeze` path.

Registered only when the `mailbox` and `organization` starters are also selected; every route needs
`mail_metrics:read`. They read only and return no message body, HTML, recipient, or attachment.

| Operation | Method and path | Success |
|---|---|---|
| Overview | `GET /v1/operator/mail-metrics?date=&days=` | `200 mail metrics` |
| Organizations for a day | `GET /v1/operator/mail-metrics/organizations?date=&q=&page=&per_page=` | `200` paginated `mail organization` list |
| Outbound log | `GET /v1/operator/outbound-messages?date=&organization_id=&mailbox_id=&status=&page=&per_page=` | `200` paginated `outbound message` list |

- `date` is a UTC calendar day `YYYY-MM-DD`, default today (UTC); a future day returns
  `400 COMMON.INVALID_INPUT`. A day runs from 00:00 UTC to the next 00:00 UTC.
- `days` is 1–31 (default 7): the trend ends on `date`, oldest first, one entry per day including
  empty days.
- `per_page` is 1–100 (default 20). `q` is at most 100 characters and matches the organization name
  case-insensitively as a literal substring. `status` is `sent`, `failed`, or `queued`.
  `organization_id` and `mailbox_id` are positive integers. Invalid values return
  `400 COMMON.INVALID_INPUT`.

Counting rules:

- A counted message is an outbound message sent through Zmail (not a synced Gmail or Outlook copy)
  stored in a mailbox that is not deleted and belongs to an organization. It counts once, on the UTC
  day its record was created, under its current status: `sent`, `failed`, or `queued`. Test sends and
  the messages a broadcast created count; inbound mail, broadcast recipients that have no message
  yet, and transactional messages do not.
- `delivered`, `bounced`, and `complained` count the day's messages with at least one receipt of
  that kind, so duplicate receipts never change a number. They are a separate view from the status
  counts.
- `organizations` counts every existing organization, including those with no mail or mailbox.
  `members` counts distinct users with a membership in any organization (a user in two organizations
  counts once); deleted accounts are excluded and `disabled_members` reports how many are disabled.
  An organization row's `members` counts its memberships the same way.
- Membership and mail counts are aggregated separately and then joined, so member counts never
  multiply mail counts.

A mail metrics overview is `{ date, organizations, members, disabled_members, mailboxes, day, trend }`
with `day = { sent, failed, queued, delivered, bounced, complained }` and
`trend = [{ date, sent, failed, queued }]`.

A mail organization is `{ id, name, members, mailboxes, sent, failed, queued }`. Every organization
matching `q` is listed, including those with zero mail, ordered by `sent` descending and then by
ascending organization ID.

An outbound message is `{ id, organization_id, organization_name, mailbox_id, mailbox_address,
from_address, subject, status, failure_code, last_event, outbound_provider, created_at,
send_attempted_at, broadcast_id }`,
ordered by `created_at` and then `id`, both descending. `last_event` summarizes the delivery receipts
as in [`MAILBOXES.md`](MAILBOXES.md) and is empty when none arrived; `outbound_provider` names the
provider that sent the message (`cloudflare`, `ses`, `log`, or `""` before a send finishes);
`send_attempted_at` may be `null`. `broadcast_id` names the broadcast of the same organization that
created the message, or is `null`; only such a message has a readable body
([Broadcast Content](#broadcast-content)).

## Broadcast Content

Registered only when the `mailbox` and `organization` starters are also selected. By the owner's
decision, an operator may read a body **only for organization broadcast mail**: never ordinary
business outbound, private inbox mail, synced Gmail or Outlook copies, or transactional system mail
(login codes, account recovery), which lives in its own table and has no route here.

| Operation | Method and path | Capability | Success |
|---|---|---|---|
| Read one broadcast message's text | `POST /v1/operator/outbound-messages/{organization_id}/{message_id}/content` with `{ reason }` | `mail_content:read` | `200 broadcast content` |
| Content access records | `GET /v1/operator/content-access-audits?organization_id=&viewer_user_id=&from=&to=&page=&per_page=` | `mail_content:read` or `operator:manage` | `200` paginated `content access` list |

Reading:

- The read is an unsafe request: `Origin` and `X-CSRF-Token` are required as on every unsafe
  operator route, and the audit middleware records the request (never its body).
- `reason` is trimmed and must be 1–500 characters with no control character other than line breaks
  and tabs; otherwise `422 COMMON.VALIDATION_FAILED`.
- No message with `message_id` is stored in an existing mailbox of `organization_id` (including a
  real message of another organization): `404 MAILBOX.MESSAGE_NOT_FOUND`.
- The message is in that organization but is not outbound, not sent through Zmail, or not created
  by a broadcast of that same organization: `403 OPERATOR.CONTENT_NOT_ELIGIBLE`. Refused reads write
  no content access record.
- In one transaction the API checks the message, stores the content access record, then loads the
  body. If the record cannot be stored or the transaction cannot commit, the response is
  `503 COMMON.SERVICE_UNAVAILABLE` and carries no body.
- Removing the add-on or revoking the grant applies on the next request, like every grant change.
- Neither the body nor the reason is written to the application log.

A broadcast content is `{ access_id, organization_id, message_id, broadcast_id, subject,
from_address, created_at, text, text_source }`. `text` is the stored text part (`text_source =
"text"`); when that is blank, it is the HTML part converted to readable text (`text_source =
"html"`): script, style, head, and embedded content dropped, block elements and `<br>` become line
breaks, entities decoded, nothing fetched. HTML, images, attachments, and recipients are never
returned; clients show `text` as plain text and must not cache it.

A content access is `{ id, viewer_user_id, organization_id, organization_name, message_id, reason,
accessed_at }`, newest first (`accessed_at`, then `id`, descending). It never holds a body, subject,
code, or recipient address, and it outlives the message, organization, and account it names
(`organization_name` is empty once the organization is gone). `from` and `to` are RFC 3339 instants;
`from` is inclusive, `to` exclusive and must be after `from`. `organization_id` and `viewer_user_id`
are positive integers and `per_page` is 1–100 (default 20). Invalid values return
`400 COMMON.INVALID_INPUT`.

## Webhooks

Registered only when the `webhook` starter is also selected. Every route is nested under one
organization and reuses the organization-scoped queries and representations of
[`WEBHOOKS.md`](WEBHOOKS.md), so signing secrets, ciphertext, event payloads, signatures, and target
response bodies are never returned.

| Operation | Method and path | Success |
|---|---|---|
| List endpoints | `GET /v1/operator/organizations/:id/webhook-endpoints` | `200` paginated endpoint list |
| List deliveries | `GET /v1/operator/organizations/:id/webhook-deliveries?endpoint_id=&status=` | `200` paginated delivery list |
| List attempts | `GET /v1/operator/organizations/:id/webhook-deliveries/:delivery_id/attempts` | `200` paginated attempt list |
| Replay delivery | `POST /v1/operator/organizations/:id/webhook-deliveries/:delivery_id/replay` | `200` delivery |

- An unknown organization returns `404 ORGANIZATION.NOT_FOUND` before any webhook lookup. A delivery
  that belongs to another organization returns `404 WEBHOOK.DELIVERY_NOT_FOUND`.
- `status` is a delivery status and `endpoint_id` a positive integer; invalid filters and IDs return
  `400 COMMON.INVALID_INPUT`.
- Replay is the operator replay rule of `WEBHOOKS.md` with the operator as actor: the delivery must
  be terminal, below the replay limit, and its endpoint active, otherwise
  `409 WEBHOOK.REPLAY_NOT_ALLOWED`. It keeps the original message ID and returns the delivery as
  `pending`. Each accepted replay starts one new delivery cycle, so the command is not idempotent.
  It writes the webhook starter's replay audit record in addition to the request audit record.
- Operators cannot create, update, disable, delete, or test endpoints or rotate secrets.

## Notification Deliveries

Registered only when the `notification` starter is also selected.

`GET /v1/operator/notification-deliveries?status=&channel=&user_id=&page=&per_page=` returns the
platform's channel delivery ledger, newest first (descending delivery ID), paginated.

A delivery is `{ id, notification_id, user_id, kind, channel, status, attempts, last_failure_code,
available_at, delivered_at, created_at, updated_at }`. `status` is `pending`, `processing`,
`delivered`, or `failed`; `channel` is `in_app` or `email`; `user_id` is the recipient;
`delivered_at` may be `null`. Notification titles, bodies, action URLs, and destination addresses are
never returned. Invalid filters return `400 COMMON.INVALID_INPUT`. The endpoint reads only.

## System Status

`GET /v1/operator/system` returns `{ version, revision, go_version, starters, database }`.
`version` and `revision` come from Go build metadata (`revision` is the first 12 characters of the
VCS revision, empty when unavailable); `starters` lists the default starters followed by the selected
optional starters; `database` is `ok` or `unavailable`.

## Backups

`GET /v1/operator/backups` requires `operator:manage` and returns the offsite encrypted backup
configuration summary, health status, and bounded recent run ledger (at most 20 runs, newest first):

```json
{
  "enabled": true,
  "status": "healthy",
  "storage": {
    "endpoint_host": "s3.example.com",
    "region": "auto",
    "bucket": "zmail-prod-backups",
    "prefix": "zmail-backups"
  },
  "encryption": "aes-256-gcm",
  "schedule_interval": "24h0m0s",
  "retention": { "daily": 7, "weekly": 4 },
  "latest_run": { "...": "nullable OperatorBackupRun" },
  "latest_successful_at": "2026-12-02T03:00:12Z",
  "recent_runs": []
}
```

- `status` is `disabled` when `BACKUP_ENABLED` is false, `never_run` when enabled with no recorded
  runs, `failing` when the most recent run failed, `degraded` when the latest successful backup is
  older than `1.5 * BACKUP_SCHEDULE_INTERVAL`, or `healthy`.
- Object storage credentials (`BACKUP_ACCESS_KEY_ID`, `BACKUP_SECRET_ACCESS_KEY`) and the
  client-side encryption key (`BACKUP_ENCRYPTION_KEY`) are never returned. `storage.endpoint_host`
  contains only the host (and port if present).
- Each run in `recent_runs` is `{ id, backup_id, status, trigger, storage_key, encryption,
  size_bytes, database_bytes, attachments_bytes, attachment_count, ciphertext_sha256, pruned_count,
  error_summary, started_at, completed_at, duration_ms }`. `status` is `succeeded` or `failed`;
  `trigger` is `scheduled` or `manual`. The endpoint reads only.

## Configuration

| Variable | Required | Rule |
|---|---|---|
| `OPERATOR_ALLOWED_ORIGINS` | When selected | Exact `scheme://host[:port]` origins, comma separated; `https` in production; no wildcards or paths |
| `OPERATOR_SESSION_COOKIE_NAME` | No | Cookie token; in production it must start with `__Host-`, which is allowed only there |
