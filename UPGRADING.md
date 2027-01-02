# Upgrading FastBuild

This guide lists changes that a downstream fork must review when it pulls a newer FastBuild. Each entry
has an impact level:

- **High**: the fork fails to build, or behavior changes, until it acts.
- **Medium**: builds and runs, but a documented rule changed; code that follows the old rule should
  be updated.
- **Low**: cleanup that only matters if the fork used the affected code.

Newest changes come first. Merge the upstream branch, run `make check`, then work through the
entries in order.

## Unreleased — Interrupted sends and mail of departed owners

### Medium — Migration `2027_01_14_090000_add_mail_in_flight_index`, `transport.unknown_outcome` on mailbox messages

- **Migration.** Adds the partial index `idx_mail_messages_in_flight`, which stays nearly empty.
  Building it scans `mail_messages` once and blocks writes meanwhile; on a large table build it first:

  ```sql
  CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_in_flight
    ON mail_messages (send_lane, send_attempted_at)
    WHERE direction = 'outbound' AND status = 'queued' AND queued_reason IS NULL;
  ```

- **First worker rounds.** Messages already stuck in `queued` become `failed` with
  `transport.unknown_outcome`, and mailboxes with webhooks on publish `mail.message.failed` for each. Messages
  waiting in mailboxes that already await handover are canceled when they come due.
- **Clients.** Handle `transport.unknown_outcome` on mailbox messages like `transport.unreachable`: the
  recipient may have received the message.
- **Forks with their own `domain.MailboxRepository`** implement `CountMailboxOutboundSince` and
  `FailInterruptedSends`.

## Unreleased — 25 MiB attachments and 40 MiB inbound mail

### Medium — Migration `2027_01_13_090000_raise_mail_size_limits`, API memory, deploy the API first

A message now carries up to 25 MiB of attachments (was 4 MiB), inbound raw mail and mail app
submissions up to 40 MiB (were 5 MiB and 8 MiB). The send routes accept a 36 MiB body whatever
`MIDDLEWARE_BODY_LIMIT_MB` says.

- **Migration.** Raises the size check on `mail_message_sources.raw` and stores that column and
  `mail_attachments.content` uncompressed out of line (`STORAGE EXTERNAL`). Existing rows are not
  rewritten; it takes a brief lock and no table scan beyond validating the new check.
- **Memory.** The API holds a large body in memory while it handles it. Give the API at least 1 GiB
  (`ZMAIL_API_MEMORY`, now `1g` by default in the self-host compose file, with `GOMEMLIMIT` at
  800 MiB) and keep `MAILBOX_LARGE_BODY_BUDGET_MB` (default `64`) at about one sixteenth of it:
  handling a body takes about five times its size for a moment. The default admits one message at
  the limit at a time; further ones wait up to 10 seconds. Over
  budget, large requests answer `503 COMMON.SERVICE_UNAVAILABLE` with `Retry-After`. Inbound
  deliveries are counted apart, against `MAILBOX_INBOUND_BODY_BUDGET_MB` (default `64`), and are
  refused by their headers before the body is read when they cannot be genuine.
- **Read timeout.** The API reads a request body for at most `SERVER_READ_TIMEOUT` (60 seconds,
  unchanged). A client that calls `POST /v1/outbound-mail-messages` or the mailbox send route
  directly needs about 5 Mbit/s of upload to send a message at the limit in time; raise
  `SERVER_READ_TIMEOUT` (and keep `SERVER_WRITE_TIMEOUT` above the request timeout) if your API
  clients are slower. The console uploads to the Web server, which reaches the API over the
  deployment's own network, so browsers on slow links are not affected by this timeout.
- **Reverse proxy.** A proxy in front of the Web or the API must allow a 40 MiB request body
  (nginx `client_max_body_size 40m`; Caddy has no default limit) and should not cut a request
  shorter than two minutes.
- **Providers.** Cloudflare Email Sending carries 25 MiB a message (about 18 MiB of files) and
  Amazon SES 40 MB. A message no configured provider can carry is stored `failed` with
  `failure_code` `transport.message_too_large` and answers the new `413 MAILBOX.MESSAGE_TOO_LARGE`.
  A client that switches on error codes should handle it like `MAILBOX.DELIVERY_FAILED` without
  retrying.
- **Mail edge.** Redeploy `deploy/cloudflare/email-worker` so it forwards messages up to 25 MiB
  (Cloudflare Email Routing's own limit); the old worker keeps refusing mail over 5 MiB.
- **Order.** Migrate and deploy the API before the Web: the new Web lets people attach files the
  old API refuses with `422 MAILBOX.MESSAGE_INVALID` or `413 COMMON.REQUEST_TOO_LARGE`.
- **Database size.** Mail bytes stay in PostgreSQL, so backups grow with them. Moving them to
  object storage is the recorded follow-up in `docs/plans/large-attachments.plan.md`.

## Unreleased — Personal and team spaces

### Medium — Console navigation and settings addresses

Run the migrations, then deploy the API before the Web; an older Web keeps working with the new API.

- `organizations.kind` is `team` unless the row is a personal space. Code that creates organizations
  needs no change; code that invites, transfers, or deletes must expect
  `409 ORGANIZATION.PERSONAL_SPACE`.
- Console menu items live in `console/_components/console-nav-items.ts`. Items installed by plugins
  stay in the `web.console.nav` slot of `console/layout.tsx` and show in a team's main menu.
- `OrganizationSwitcher`, `WorkspaceModeToggle`, and `useIsPersonalMode()` are gone. Use
  `SpaceSwitcher`, and `useIsPersonalSpace()` or `useMailOrganization().organization.personal`.
- `/console/settings`, `/console/organizations`, and `/console/usage` redirect to the account, team,
  and overview pages.

## Unreleased — Web console visual language

### Low — Theme tokens, depth utilities, and primitive variants

The Web half moved to an AffectUI-inspired, ink-on-white look. The API, the contracts, and the mock
BFF are unchanged and there is no migration. A fork that customizes `web/src/themes/` or styles its
own components with the depth utilities should review:

- Depth has three levels. `--aff-card` (`shadow-card`) is one 7% hairline (`--edge-card`; a 7% white
  edge in dark mode), `--aff-field`, `--aff-field-hover`, and `--aff-field-focus` are single 9%,
  14%, and 45% edges with no focus glow, and only `--aff-popover`, `--aff-dialog`, and the new
  `--aff-tooltip` cast a shadow. Do not nest one `shadow-card` surface in another; group content in
  a panel with spacing, `bg-well`, or a `bg-divider` rule.
- New tokens and utilities: `--aff-pill` (`shadow-pill`, for a selected nav item or segmented tab),
  `shadow-hairline`, `--well` (`bg-well`), `--divider` (`bg-divider`), `--btn-primary-edge-hover`,
  and `.affect-outline` for outline buttons. `--btn-primary-shadow` is one 1px drop.
- The `--edge-*` tokens are translucent (`rgb(0 0 0 / …)`) instead of solid hex, so an edge reads
  the same on any surface.
- New variants: `ghost` on `SelectTrigger` and on `Textarea`. `Alert` uses `bg-well` by default and
  `bg-error-subtle` for `destructive`.

## Unreleased — Resuming a test wave paused during its wait

### Low — No deploy order

`POST /v1/mail-broadcasts/{id}/resumptions` on a staged broadcast whose test wave was done when an
owner paused it now answers `paused` with `test_wave_complete` and the `resume_at` it had (or
`test_wait_minutes` from the resume when the wave finished while paused), instead of `sending` with
the worker restarting the wait on its next round. Pausing a waiting test wave keeps its `resume_at`
next to `paused_by_owner`. No field or code is new, and the Web already labels the waiting state, so
either half can ship first. A fork that implements `domain.MailBroadcastRepository` must add the
`now time.Time` parameter to `ResumeBroadcast`. See "Staged Sending And Automatic Pause" in
`contracts/MAILBOXES.md`.

## Unreleased — Sign in with Google

### Medium — Migration `2026_12_29_090000_add_user_identities`

It adds the nullable column `users.email_verified_at` and two new tables, `user_identities` (one row
per linked Google subject, unique on `(provider, subject)`, deleted when its account is deleted) and
`oauth_sign_in_states` (pending sign-ins, 10 minutes each). Adding a nullable column without a
default only changes the catalog, but the `ALTER TABLE` takes a short `ACCESS EXCLUSIVE` lock on
`users`, which every authenticated request reads; run it off-peak with a `lock_timeout` (for example
`SET lock_timeout = '5s'`) and retry if it times out. The new tables are created empty and lock
nothing else. Down drops both tables and the column: Google links and pending sign-ins are lost,
and linked accounts keep signing in with a password or password reset.

### Medium — Configure the Google OAuth client to turn it on

"Continue with Google" stays hidden until the API has `GOOGLE_OAUTH_CLIENT_ID` and
`GOOGLE_OAUTH_CLIENT_SECRET` (set both or neither; one alone fails startup). In Google Cloud Console
create an OAuth client of type "Web application" and add the authorized redirect URI
`<NEXT_PUBLIC_APP_URL>/api/auth/google/callback` (for example
`https://mail.example.com/api/auth/google/callback`, and `http://localhost:3000/api/auth/google/callback`
for local development). The consent screen needs only the `openid`, `email`, and `profile` scopes.
The self-hosting compose file passes both variables to the API. This client is separate from
`EXTERNAL_MAIL_GMAIL_CLIENT_*`; reusing one Google client for both works when it lists both
redirect URIs.

### Medium — Google sign-in takes over unverified accounts with the same email

When a Google sign-in links to an existing account whose email was never verified (accounts created
before `users.email_verified_at` existed, or by username registration without an email code), the
password is cleared and every session of that account is revoked with reason `identity_linked`.
This stops anyone who pre-registered someone else's email from keeping access. Affected people sign
in with Google or set a new password through forgot-password. Accounts with a verified email keep
their password and sessions.

### Medium — New routes and error codes

`GET /v1/auth/providers`, `POST /v1/auth/google/authorizations`, and `POST /v1/auth/google/sessions`
are public; the two Google routes share the login per-IP quota. New error codes:
`AUTH.GOOGLE_NOT_CONFIGURED`, `AUTH.GOOGLE_STATE_INVALID`, `AUTH.GOOGLE_EMAIL_UNVERIFIED`,
`AUTH.GOOGLE_REGISTRATION_CLOSED`, and `AUTH.GOOGLE_SIGN_IN_FAILED`. The Web adds
`GET /api/auth/google` and `GET /api/auth/google/callback`. See "Sign in with Google" in
`contracts/AUTHENTICATION.md`.

### Low — `user.NewHandler` takes a `GoogleSignInService`

`user.NewHandler` gains a final `GoogleSignInService` argument (the user service implements it; nil
disables the routes' Google behavior), and `domain.User` gains `EmailVerifiedAt`, which stays out of
JSON. A fork that builds the handler by hand or copies users field by field updates those call sites.

## Unreleased — Developer access

### High — Deploy the Web before the API

Organization, context, and member responses gain `features.developer` and `developer_scope`. The
Web parses them with strict schemas, so an older Web rejects the new API response. Ship the Web
first: the new Web reads an older API's views as having no developer grant.

### Medium — New table `member_developer_grants`

Migration `2026_12_28_090000_add_member_developer_grants` (organization starter) creates
`member_developer_grants`: one row per membership (primary key `membership_id`, `ON DELETE
CASCADE`), its `organization_id`, `all_domains`, `scope_domains` (`text`, a JSON array), and
`granted_by`, with the check `chk_member_developer_grants_scope` (all domains or at least one
domain). It only creates a table; its foreign keys take a brief `SHARE ROW EXCLUSIVE` lock on
`organization_memberships`, `organizations`, and `users` while the table is created, which blocks
writes to those tables for that moment but not reads. The same migration creates
`organization_invitation_developer_grants` (primary key `invitation_id`, `ON DELETE CASCADE`), which
marks invitations and roster rows that give developer access on accept, scoped to the organization's
default mail domain then. Migration
`2026_12_28_090100_add_webhook_endpoint_developer_owned` (webhook starter) adds
`webhook_endpoints.developer_owned boolean NOT NULL DEFAULT false`; the constant default makes this
a catalog-only change, but `ADD COLUMN` still takes an `ACCESS EXCLUSIVE` lock on
`webhook_endpoints` for that moment, so run it outside a long transaction that reads endpoints.
Existing endpoints stay organization-owned. Rolling back drops the column and every developer grant.

### Medium — Developer grant widens owner/admin-only routes

A member with the `developer` feature may now manage transactional templates within the grant's
sending domains, manage the webhooks they created, list and remove suppressions, and read send
lanes and organization usage. Transactional sends by a member's API key, and console test sends by
a member, now need the developer grant (`403 ORGANIZATION.FEATURE_NOT_GRANTED` otherwise) and a
sender inside the grant (`403 DEVELOPER.DOMAIN_NOT_ALLOWED`). A fork that relied on a member key
with only `api_keys` sending transactional mail must grant `developer`. Webhook endpoints created by
a member receive only `email.*` events from senders inside the creator's current grant. See
"Developer access" in `contracts/MAILBOXES.md` and `contracts/WEBHOOKS.md`.
## Unreleased — Resending member welcome mail

### Low — Deploy the API before the Web

The Web gains `GET`/`POST /api/member-welcome-mails` and reads three new error codes
(`MAILBOX.WELCOME_NOT_ELIGIBLE`, `MAILBOX.WELCOME_DISABLED`, `MAILBOX.WELCOME_RESEND_LIMITED`).
Against an older API the new welcome status list on the Invitations tab shows a load error; nothing
else changes, so ship the API first.

### Medium — Resend columns on `member_welcome_mails`

Migration `2026_12_27_140000_add_member_welcome_resends` adds `last_sent_at`, `resend_count`,
`resend_window_started_at`, and `resend_window_count` to `member_welcome_mails`, plus a check that
the counters are not negative. Every column is nullable or has a constant default, so PostgreSQL
adds them without rewriting the table. The table stays one row per mailbox, now pointing at the
latest welcome mail. Roll it back before `2026_12_26_100000_add_member_welcome_mail`.

### Medium — Owners and admins can resend a welcome mail

`GET /v1/member-welcome-mails` lists every mailbox that can be welcomed with its latest welcome
(`not_sent`, `queued`, `sent`, `failed`, `suppressed`, or `expired`), without recipient addresses.
`POST /v1/member-welcome-mails` with `{ "mailbox_id" }` stores a new transactional message keyed
`member-welcome:<mailbox id>:<n>`, at most once a minute and five times in 24 hours per mailbox
(`429 MAILBOX.WELCOME_RESEND_LIMITED` with `Retry-After`), and is audited as
`member_welcome_mails.resend`. A fork that counts send-log rows by the exact key
`member-welcome:<mailbox id>` should match the `member-welcome:<mailbox id>:` prefix too. See
"Welcome Mail Status" and "Resending A Welcome Mail" in `contracts/MAILBOXES.md`.
## Unreleased — Default mail domain

### High — Deploy the Web before the API

Connected domains (`GET /v1/mail-domains` and every answer carrying one domain) gain the required
fields `default` and `mailbox_count`, and each `GET /v1/mailbox-domains` item gains `default`. A Web
that parses these responses with strict schemas rejects the new fields, so ship the Web first: the
new Web reads an older API's answers as having no default and no mailbox counts.

### Medium — One column and one index on `mail_domains`

Migration `2026_12_27_120000_add_mail_domain_default` adds `mail_domains.is_default`
(`boolean NOT NULL DEFAULT false`) and the partial unique index `idx_mail_domains_default` on
`(organization_id) WHERE is_default`. A column with a constant default only changes the catalog,
but the `ALTER TABLE` takes a short `ACCESS EXCLUSIVE` lock on `mail_domains`, and the plain
`CREATE UNIQUE INDEX` holds a `SHARE` lock that blocks connecting, checking, and removing domains
while it builds; the table holds at most ten rows per organization, so both finish quickly. Run it
off-peak with a `lock_timeout` (for example `SET lock_timeout = '5s'`). Every existing domain starts
unmarked, so each organization's oldest verified domain is its default until an owner or admin
chooses one. Down drops the index and the column, and every organization falls back to its oldest
verified domain.

### Medium — `PUT /v1/mail-domains/:domain_id/default`

Owners and admins mark a verified domain as the organization's default; a pending one is
`422 MAILBOX.DOMAIN_NOT_VERIFIED`. Without a chosen domain, or while the chosen one is pending, the
verified domain connected first is the default, and removing the chosen domain falls back to it. The
default only decides what new-mailbox forms preselect; an empty `domain` on `POST /v1/mailboxes`
still means the shared domain. `domain.MailDomainRepository` gains `SetDefaultDomain` and
`CountMailboxesByDomain`, and `mailbox.Service` gains `SetDefaultMailDomain`; a fork with its own
implementation or test double adds them. See "Domains" in `contracts/MAILBOXES.md`.

## Unreleased — Member welcome mail

### High — Deploy the Web before the API

Roster import results gain required fields (`welcome_mail_status` and `welcome_mail_error_code` on
each row, `welcome_mails_queued` and `welcome_mails_failed` on the result). The Web parses responses
with strict schemas, so an older Web rejects the new API response. Ship the Web first: the new Web
reads an older API's import result as having sent no welcome mail.

### Medium — Two new tables

Migration `2026_12_26_100000_add_member_welcome_mail` creates `member_welcome_settings` (one row per
organization: on or off, language, subject, body) and `member_welcome_mails` (one row per welcomed
mailbox, unique on `mailbox_id`, with a nullable foreign key to `transactional_messages`). It only
creates tables and takes no lock on existing ones. Because of that foreign key, roll this migration
back before rolling back `create_transactional_messages`.

### Medium — Welcome mail on new member mailboxes

When a roster import or an admin creates a personal mailbox for a member, the API queues one welcome
email through the transactional mail pipeline, so it appears in the send log with the template key
`member-welcome` and the idempotency key `member-welcome:<mailbox id>`. It needs
`MAILBOX_SECRET_ENCRYPTION_KEY`, `MAILBOX_PUBLIC_URL`, and a verified organization domain for the
`no-reply@` sender; without them the row reports `not_configured` and nothing is sent. It does not
need `MAILBOX_TRANSACTIONAL_ENABLED`, which still governs API-key sends only. New routes:
`GET`/`PUT /v1/member-welcome-mail-setting` and `POST /v1/member-welcome-mail-previews` (owners and
admins). A fork that calls the transactional dispatch tail directly should use
`dispatchTransactionalSoon`, which now holds it. See "Member Welcome Mail" in
`contracts/MAILBOXES.md`.

## Unreleased — Organization and sending-domain restrictions on API keys

### Medium — Optional key restrictions, two error codes, and a migration on `api_keys`

`POST /v1/api-keys` accepts an optional `organization_id` and, with it, an optional
`sending_domains` list. A bound key acts in its organization without `Organization-Id` and answers
`403 API_KEY.ORGANIZATION_MISMATCH` for any other; a domain-restricted key sending from another
domain answers `403 API_KEY.DOMAIN_NOT_ALLOWED` on `POST /v1/outbound-mail-messages` and
`POST /v1/transactional-messages`. Existing keys and keys created without the fields stay
unrestricted. See "Restrictions" in `contracts/API_KEYS.md`.

- Migration `2026_12_26_090000_add_api_key_restrictions` (apikey starter) adds
  `api_keys.organization_id` (`bigint`, no foreign key) and `api_keys.sending_domains` (`text`, a
  JSON array), both nullable without a default, plus the check
  `chk_api_keys_sending_domains_organization` (domains need an organization). Adding the columns
  only changes the catalog, but the `ALTER TABLE` takes a short `ACCESS EXCLUSIVE` lock on
  `api_keys`, and adding the check scans the table under that lock to validate it (every row is
  `NULL`, so it is quick on a small table). While it waits for the lock it blocks API key
  authentication; run it off-peak with a `lock_timeout` (for example `SET lock_timeout = '5s'`).
- **Down revokes restricted keys.** It runs `UPDATE api_keys SET revoked_at = now(), updated_at =
  now()` on every active key with an organization or domain list before dropping the columns,
  because older code would treat them as unrestricted. Re-applying Up does not restore them.
- `domain.SendingDomainDirectory` is bound to the mailbox service and injected into the API key
  service through the new `apikey.ProvideService`; `apikey.NewService` still builds a service that
  issues only unrestricted keys. Run `make wire` in a fork with its own injector.
- Clients that mirror error codes add `API_KEY.ORGANIZATION_MISMATCH` and
  `API_KEY.DOMAIN_NOT_ALLOWED`. On API-key routes `Organization-Id` is now described by the optional
  `APIKeyOrganizationContext` parameter in `contracts/openapi.yaml`.

## Unreleased — Template creation with an API key

### Medium — New `templates:create` scope and `POST /v1/agent-mail-templates`

API keys accept a new scope, `templates:create` (`apikey.ScopeTemplatesCreate`), and a key holding
it may create organization templates with `POST /v1/agent-mail-templates`, so an AI tool can save a
draft template without a session. The route reuses the template create path and its rules, needs the
key owner's membership plus the `api_keys` and `templates` grants, and never sends mail; see "Create
a template from an AI tool" in `contracts/MAILBOXES.md`. A fork that mirrors the scope list
(`knownScopes`, the `CreateAPIKeyRequest` enum, or the Web create dialog) adds the new value.

## Unreleased — Mail client access, part 2 (SMTP submission)

### Medium — Blind copies, the sending member, and inline attachments are stored

Migration `2026_12_25_090000_add_mail_submission_fields` adds `mail_messages.bcc_addresses`
(`text NOT NULL DEFAULT '[]'`), `mail_messages.sent_by_membership_id` (`bigint`, no foreign key),
`mail_attachments.content_id` (`varchar(250) NOT NULL DEFAULT ''`, a bare token without angle
brackets or spaces), and `mail_attachments.inline` (`boolean NOT NULL DEFAULT false`). Every column
has a constant default, so PostgreSQL only changes the catalog and rewrites no row, but each `ALTER
TABLE` takes a short `ACCESS EXCLUSIVE` lock on `mail_messages` and `mail_attachments` that waits
behind running queries and blocks new ones while it waits. Run it off-peak and with a
`lock_timeout` (for example `SET lock_timeout = '5s'`) so a long query makes it retry instead of
queueing traffic behind it. Down drops the four columns and forgets blind copies and inline
placement.

### Medium — SMTP submission in `fastbuild mail:gateway`

- `MAIL_GATEWAY_SMTPS_ADDR` (implicit TLS) and `MAIL_GATEWAY_SUBMISSION_ADDR` (STARTTLS; AUTH only
  after STARTTLS) turn on SMTP submission in the existing gateway process; each stays off when
  empty, and the gateway now starts when any of the three listen addresses is set. In a container
  bind unprivileged ports such as `:1465` and `:1587` and publish `465:1465` and `587:1587`. The
  listeners reuse `MAIL_GATEWAY_TLS_CERT_FILE`/`KEY_FILE`, the connection caps, the health address,
  and one sign-in limiter shared with IMAP, so failures over either protocol lock both.
- Point DNS `smtp.zmail.im` (or your `MAIL_GATEWAY_PUBLIC_SMTP_HOST`) at the gateway and make sure
  its certificate covers that name. `MAIL_GATEWAY_PUBLIC_SMTP_HOST`, `MAIL_GATEWAY_PUBLIC_SMTP_PORT`,
  and `MAIL_GATEWAY_PUBLIC_SUBMISSION_PORT` (default `smtp.zmail.im`, `465`, `587`) are what the
  console shows.
- Mail client passwords now accept the `smtp` scope; `GET /v1/mail-app-passwords` reports
  `server.smtp_host`, `smtp_port`, `smtp_security`, and `smtp_starttls_port`. Messages a mail app
  submits count in the personal send lane and queue at its limit like console sends.
- `imapgateway.Config` gains `Limiter`; the sign-in limiter moved to package
  `mailbox/mailclientauth`. `domain.MailSubmissionStore` is bound to the mailbox service and exposed
  as `app.Application.MailSubmissions`; run `make wire` in a fork with its own injector.

## Unreleased — Mail client access, part 1

### High — Deploy the Web before the API

Member features gain `mail_clients`: the organization context, the member list, member feature
updates, and invitations report it beside `broadcasts`, `contacts`, `templates`, and `api_keys`. A Web
console from before this change validates member features strictly and fails against the new API,
so roll the Web forward first. Existing memberships and pending invitations are granted
`mail_clients`; owners and admins always have it.

### Medium — Mail client passwords

- New routes `GET/POST /v1/mail-app-passwords`, `DELETE /v1/mail-app-passwords/:password_id`,
  `GET /v1/mail-app-password-directory`, `DELETE /v1/mail-app-password-directory/:password_id`, and
  `GET/PUT /v1/mail-client-settings`; see "Mail Client Access" in `contracts/MAILBOXES.md`.
- `MAIL_APP_PASSWORD_PEPPER` (at least 32 characters) keys the stored hash of every mail client
  password. It has no default in any environment: without it creating a password answers
  `503 COMMON.SERVICE_UNAVAILABLE` and the list reports `access.reason` `unavailable`. Generate it
  once with a secret manager and never rotate it casually: a new pepper invalidates every existing
  mail client password.
- `MAIL_GATEWAY_PUBLIC_IMAP_HOST` and `MAIL_GATEWAY_PUBLIC_IMAP_PORT` name the IMAP server the
  console shows (default `imap.zmail.im:993`).
- `mailbox.ProvideService` takes a trailing `domain.CredentialReverifier`, bound to the user
  service in the user starter's provider set; a fork that calls it by hand passes the user service
  or nil (which refuses creating mail client passwords). Run `make wire`.
- `mail:broadcast:work` now also deletes mail client passwords revoked more than 90 days ago, as its
  last step.
- Creating a mail client password with the `smtp` scope answers `422` with `errors.scopes` until
  mail submission ships; only `["imap"]` is accepted.

### Medium — Read-only IMAP gateway

- New operator command `fastbuild mail:gateway` serves mailboxes to mail apps over implicit-TLS
  IMAP (read-only: no APPEND, COPY, MOVE, or folder changes). It exits cleanly while
  `MAIL_GATEWAY_IMAP_ADDR` is empty, so existing deployments are unaffected. Enabling it needs the
  mailbox starter, `MAIL_APP_PASSWORD_PEPPER`, and `MAIL_GATEWAY_TLS_CERT_FILE` /
  `MAIL_GATEWAY_TLS_KEY_FILE`; see `api/docs/CONFIGURATION.md` for the caps, the health address,
  and `MAIL_GATEWAY_REVALIDATE_INTERVAL` (at most `30s`).
- New dependency `github.com/emersion/go-imap/v2` pinned at `v2.0.0-beta.9` (MIT, with
  `go-message` and `go-sasl`); only `internal/modules/mailbox/imapgateway` imports it.
- `domain.MailClientStore` is new and `app.Application` gains `MailClients`, bound to the mailbox
  service in its provider set. Run `make wire`.

### Medium — Migrations `2026_12_24_090000` to `2026_12_24_120000`

- `2026_12_24_090000_add_mail_message_sources` (mailbox starter) creates `mail_message_sources`; no
  existing table is locked.
- `2026_12_24_100000_add_mail_imap_uids` (mailbox starter) creates `mail_imap_folders` and
  `mail_imap_uids`, numbers every existing message in one `INSERT … SELECT` over all of
  `mail_messages`, and adds an `AFTER INSERT OR UPDATE OF placement, folder_id, status, mailbox_id`
  trigger on `mail_messages` and an `AFTER DELETE` trigger on `mail_folders`. The migration first takes a
  `SHARE ROW EXCLUSIVE` lock on `mail_messages` (and `CREATE TRIGGER` the same lock on `mail_folders`)
  for the rest of its transaction, so no message is written between the backfill and the trigger; this blocks
  inbound delivery, sending, and organizing while the backfill scans the table, so run it outside
  peak mail traffic on large mail stores. Afterwards every insert and every placement or status
  change of a message also writes one row to each UID table; two writers filing mail into the same
  folder wait for each other's commit.
- `2026_12_24_110000_add_mail_client_feature_grants` (organization starter) adds
  `can_use_mail_clients boolean NOT NULL DEFAULT true` to `organization_memberships` and
  `organization_invitations`. A constant default does not rewrite either table; each `ALTER TABLE`
  takes a brief `ACCESS EXCLUSIVE` lock.
- `2026_12_24_120000_add_mail_app_passwords` (mailbox starter) creates `mail_app_passwords` and
  `mail_client_settings`.

The golden schema now also pins functions (by signature and body digest) and triggers; a fork that
adds its own functions or triggers regenerates `testdata/schema.golden.sql` with
`FASTBUILD_UPDATE_GOLDEN_SCHEMA=1`. A fork test that rolls back `2026_11_21_090000_add_mail_organize`
must first roll back `2026_12_24_100000_add_mail_imap_uids`, whose trigger depends on
`mail_messages.placement` and `folder_id`.

## Unreleased — Web push and new-mail notifications

### High — Deploy the Web before the API

`GET/PUT /v1/notification-preferences` returns `web_push_enabled` beside `in_app_enabled` and
`email_enabled`. A Web console from before this change validates preferences strictly and reports the
preferences as failed against the new API, so roll the Web forward first. `PUT` keeps accepting the
old two-field body; an omitted `web_push_enabled` keeps the stored value.

### Medium — Migration `2026_12_23_090000_add_web_push` and new constructor arguments

The migration (notification starter) replaces the `notification_deliveries_channel_check` constraint
to allow `web_push`, adds `notification_preferences.web_push_enabled boolean NOT NULL DEFAULT true`,
and creates `notification_web_push_subscriptions`. PostgreSQL validates the new check by scanning
`notification_deliveries` and adds the column with a constant default without rewriting the table;
both `ALTER TABLE` statements take brief `ACCESS EXCLUSIVE` locks, so run it outside peak
notification traffic on large ledgers. Existing users read as push enabled, which sends nothing until
they register a device.

`notification.NewService` takes a last `webPushSender` argument (nil disables push), provided by
`ProvideWebPushSender` from `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, and
`WEB_PUSH_SUBJECT`; `Service.ReplacePreference` takes a `*bool` for web push.
`mailbox.ProvideService` takes a last `domain.NotificationPublisher`: a newly stored inbound message
now publishes `mail.received` (`in_app`, `web_push`) to everyone who can read the mailbox (see
`contracts/MAILBOXES.md`, "New-Mail Notifications"), so with the notification starter on, every new
inbound message appears in the readers' notification centers. The `notification:work` worker now also
sends pushes (see `contracts/NOTIFICATIONS.md`, "Web Push").

## Unreleased — Broadcast progress and notices

### High — Deploy the Web before the API

A broadcast read with `GET /v1/mail-broadcasts/{id}` gains `progress` (send rate, estimated finish,
and when the 24-hour broadcast limit lets it continue); every broadcast view carries the key, null
outside that read. A Web console from before this change validates broadcasts strictly and fails
against the new API. The new Web treats a missing `progress` as none, so roll the Web forward first.

### Medium — `mailbox.NewService` takes a broadcast notice sender

Migration `2026_12_20_090000_add_broadcast_notices` (mailbox starter) adds `started_by`,
`notice_state`, and `notice_count` to `mail_broadcasts`; existing broadcasts are recorded as already
told, so the deploy sends no notices about the past. The `mail:broadcast:work` worker now tells the
person who started a broadcast when it finishes, fails, pauses on its own, or waits for the send
limit: an in-app notification when the notification starter runs, and an email through the system
mailer (`MAIL_PROVIDER`, `MAIL_FROM`) when it is configured (see `contracts/MAILBOXES.md`,
"Notices"). `mailbox.NewService` gains a last `broadcastNoticeSender` argument (nil sends none),
provided by `NewBroadcastNoticeSender`; `domain.MailBroadcastRepository` gains
`CountRecipientsFinishedSince`, `NthBroadcastAttemptSince`, `ListBroadcastNoticesDue`, and
`MarkBroadcastNoticed`; `domain.MailBroadcast` gains `StartedBy`.
## Unreleased — Mail domain error codes

### Low — Domains gain `last_error_code`

Migration `2026_12_19_090000_add_mail_domain_error_code` (mailbox starter) adds
`mail_domains.last_error_code varchar(64) NOT NULL DEFAULT ''`. PostgreSQL adds a column with a
constant default without rewriting the table; the `ALTER TABLE` takes a brief `ACCESS EXCLUSIVE`
lock. Existing domains get an empty code until their next setup or check. The domain view returns
`last_error_code` beside `last_error` (see `contracts/MAILBOXES.md`); clients treat an unknown code
like `domain.setup_failed`.

## Unreleased — Member feature grants

### High — Deploy the Web before the API

Organization, organization-context, and organization-member views gain `features`
(`broadcasts`, `contacts`, `templates`, `api_keys`): the effective grants, all `true` for owners and
admins. A Web console from before this change validates member rows strictly and reports the members
tab as failed against the new API. Roll the Web forward first; the new Web treats a missing
`features` as every feature granted, so it works against the old API too.

### High — Members need a grant for broadcasts, contacts, templates, and API keys

Migration `2026_12_18_090000_add_member_feature_grants` (organization starter) adds
`can_use_broadcasts`, `can_use_contacts`, `can_use_templates`, and `can_use_api_keys` to
`organization_memberships`. Existing memberships get all four; a new member gets contacts and
templates only. A member without the grant gets `403 ORGANIZATION.FEATURE_NOT_GRANTED` from the
gated mailbox routes (see `contracts/MAILBOXES.md`, "Member Feature Grants"), including every API-key
route in that organization. Owners and admins change grants with
`PATCH /v1/organizations/{id}/members/{member_id}/features`; their own grants are fixed
(`409 ORGANIZATION.MEMBER_FEATURES_FIXED`).

A member with the broadcast grant may now send, pause, cancel, and resume broadcasts. Sending and
resuming still need `send` on the sender mailbox, and a member stops only broadcasts it could send.
Before, only owners and admins could do this. `domain.OrganizationContext` gains `Features` and
`CanUse`; the organization repository gains `UpdateMemberFeatures`.

## Unreleased — Connector acceptance round 3 fixes

### Low — Provider releases keep their owner

Migration `2026_12_17_090000_add_external_mail_release_owner` adds `owner_scope` (`unknown`,
`member`, `shared`) and `owner_user_id` (`ON DELETE SET NULL`) to `external_mail_provider_releases`
and backfills them from each row's connection when it still exists. A purged member's connection
now waits only for that member's pending sign-in, not anyone's; a shared one still waits for
anyone's. Rows left `unknown` keep the earlier rule and expire within 24 hours.
`domain.ExternalMailProviderRelease` gains `OwnerScope` and `OwnerUserID`.

### Low — Fake connector tenants

With `EXTERNAL_MAIL_PROVIDERS=fake` (development only; production refuses it) the fake connector now
accepts a synthetic tenant credential, so tenant connect can be exercised on a running stack. See
`api/docs/EXTERNAL_MAIL_DEVELOPMENT.md`.

## Unreleased — Copy invitation link

### High — Deploy the Web before the API

Organization invitation create and resend responses gain an optional `invitation_url`: the accept
link of the token that call minted, returned once to the owner or admin who made it, with
`Cache-Control: private, no-store`. The API sends it only when `MAILBOX_PUBLIC_URL` is set. A Web
console from before this change validates that result strictly, so against the new API it reports a
saved invitation or a sent resend as a failure and does not start the resend cooldown. Roll the Web
forward first, then the API. The new Web accepts results with or without the field, ignores result
fields it does not know, and drops a link it cannot use rather than failing. Audit metadata of
invite and resend gains `link_issued`. See [`contracts/ORGANIZATIONS.md`](contracts/ORGANIZATIONS.md).

## Unreleased — Push enablement fixes

### Medium — Production push needs to tell senders apart

With `EXTERNAL_MAIL_PUSH_ENABLED=true` in production, startup now requires `SERVER_TRUSTED_PROXIES`
or `EXTERNAL_MAIL_PUSH_DIRECT_EXPOSURE=true` (not both). Validation handshakes get a per-sender
budget of their own, and refused notifications are logged at most once a minute.

### Low — Durable provider releases

Migration `2026_12_16_090000_add_external_mail_provider_releases` adds
`external_mail_provider_releases`: a revocation records there, in its transaction, the push
subscription to stop and, for Gmail only, a sealed copy of the grant to hand back. The
`mail:external:sync` worker performs it if the process stops first. The mail worker's purge pass
deletes it after 24 hours. It outlives the connection's purge and goes with the organization, and is
never performed for an account that is in use again. Grants are now
handed back after the revocation commits rather than before. The mailbox repository implements the
new `domain.ExternalMailReleaseRepository`. A degraded push subscription is now judged only on mail
a poll inserts.

## Unreleased — Connector push subscriptions

Gmail (`users.watch` through the operator's Cloud Pub/Sub topic) and Outlook (Microsoft Graph change
notifications) tell Zmail about new mail, and the `mail:external:sync` worker fetches that connection
within seconds; polling stays as the safety net. It is off unless `EXTERNAL_MAIL_PUSH_ENABLED=true`
and a provider's push settings are set. Contract: `contracts/MAILBOXES.md`, Push Subscriptions.
Operator setup: `api/docs/EXTERNAL_MAIL_PUSH.md`. Plan: `docs/plans/connector-push.plan.md`.

### Medium — New public routes and response fields

`POST /v1/external-mail-notifications/gmail` and `POST /v1/external-mail-notifications/outlook` are
public (no session or API key; authenticated by a Google-signed OIDC token and a Graph `clientState`)
and answer `404 MAILBOX.EXTERNAL_PROVIDER_UNAVAILABLE` while push is off. A fork that puts the API
behind an allow list or a WAF must let the providers reach them. `ExternalMailConnection` gains the
required, nullable `push` object and `ExternalMailSyncRun` the required `trigger` (`poll` or `push`);
a client with strict response schemas must accept them (the Web schemas accept both as optional).
`push.status` is one of `active`, `quiet`, `degraded`, `pending`, `unsupported`, `stopped`. No error
code was added.

### Medium — Gmail push needs its service account

When `EXTERNAL_MAIL_GMAIL_PUSH_TOPIC` is set, `EXTERNAL_MAIL_GMAIL_PUSH_AUDIENCE` and
`EXTERNAL_MAIL_GMAIL_PUSH_SERVICE_ACCOUNT` are required too, in every environment; startup fails
otherwise. The topic must be in the Cloud project of the Gmail OAuth client. Gmail mailboxes assigned
from a Workspace tenant are polled, not pushed.

### Low — Migration and connector seam

Migration `2026_12_15_090000_add_external_mail_push` adds `external_mail_subscriptions` (one row per
connection, deleted with it) and `external_mail_sync_runs.triggered_by` (default `poll`, no table
rewrite). `ExternalMailConnector` gains the optional `Push ExternalMailPushSource`; a fork's own
connector compiles unchanged and simply has no push. The repository seam gains
`domain.ExternalMailPushRepository`, implemented by the mailbox repository.

## Unreleased — Tenant connect

An organization `owner` authorizes a whole Google Workspace (the organization's service account with
domain-wide delegation) or Microsoft 365 tenant (the organization's own application with application
permissions) once; owners and admins assign mailboxes from its directory to members or as shared
connected mailboxes. It is off unless `EXTERNAL_MAIL_TENANTS_ENABLED=true`. Contract: `contracts/MAILBOXES.md`, Tenant Connections. Plan:
`docs/plans/tenant-connect.plan.md`.

### Medium — New routes and response fields

Five session-only routes under `/v1/external-mail-tenants`, answering as an unavailable feature while
`EXTERNAL_MAIL_TENANTS_ENABLED` is false (the default). `ExternalMailConnection` and
`ExternalMailConnectionDirectoryEntry` gain the required, nullable `tenant_id`; the connector
`capabilities` gain the required `tenant` boolean. A client with strict response schemas must accept
them. `GET /v1/external-mail-connections` also lists the caller's tenant assignments (at most 100)
between their own and the shared connections, so it may return up to 220 items. A directory entry of
a tenant assignment carries its full `account_address` and `mailbox_id`. No error code was added:
tenants reuse `MAILBOX.EXTERNAL_*`, `MAILBOX.ACCESS_INVALID`, and `MAILBOX.ACCESS_CONFLICT`.

### Medium — Owners and admins administer tenant-assigned personal mailboxes

`MailboxAccessFor` (and every listing that hides other members' connected personal mailboxes) now
hides only those a member bound with their own grant (`Mailbox.PrivateConnected`). A personal
mailbox assigned from a tenant is at the organization's address: owners and admins get `administer`
and `see_history` (never `view`), it appears in the mailbox directory, and when its owner leaves it
awaits handover instead of being revoked; the handover makes its connection the organization's.
Code that checked `Connected() && Type == personal` to mean "a member's own account" should use
`PrivateConnected()`. The retention purge of revoked copies now skips a mailbox whose owner left and
that awaits handover, and deleting such a mailbox assigned from a tenant answers
`409 MAILBOX.ACCESS_CONFLICT`. `ExternalMailAccount` gains `DirectoryID` (the Outlook connector
reports the Microsoft user id).

### High — Roll every instance forward before switching tenant connect on

An older API or `mail:external:sync` instance would try to sync a tenant connection with an empty
account token, which fails as `needs_reconnect`. Roll every instance forward before setting
`EXTERNAL_MAIL_TENANTS_ENABLED=true` and assigning mailboxes. Microsoft tenants are accepted only with
the organization's own application; there is no admin consent redirect.

### Low — Migration `2026_12_14_090000_add_external_mail_tenants` and a new limit

The migration creates `external_mail_tenants` (a tenant identifier is live in one organization of the
instance) and `external_mail_address_records` (every reader an address had by any binding, with a
privacy floor that only rises and the member exempt from it; existing connections are recorded as
their first holders, and every binding now writes it), adds `external_mail_connections.tenant_id`,
`tenant_directory_id`, and `received_not_before` (copies received before it are never stored) with a
CHECK that a
tenant connection stores no account token, and `mailboxes.external_mail_tenant_id` with a CHECK that
only a connected mailbox has one and a partial index; no table is rewritten. Its Down refuses while a connection or mailbox
comes from a tenant. `EXTERNAL_MAIL_MAX_TENANT_ASSIGNMENTS` (default 1000, 1 to 10000; a set but
invalid value stops startup) bounds the live assignments of one tenant; an organization holds at most
50 live tenants. `EXTERNAL_MAIL_TENANTS_ENABLED` (default false) switches the feature on.

## Unreleased — Shared connected mailboxes

An `owner` or `admin` can bind a team account at an outside provider into a `shared` mailbox with
`origin` `connected` and assign members as for any shared mailbox; the connection belongs to the
organization. Contract: `contracts/MAILBOXES.md`, Shared Connected Mailboxes. Plan:
`docs/plans/shared-connected-mailboxes.plan.md`.

### Medium — New response fields and request options on the connector routes

`ExternalMailConnection` gains the required `shared` boolean, and `ExternalMailConnectionDirectoryEntry`
gains the required `shared`, `account_address`, and `mailbox_id` (both `null` for a member's own
account, filled for a shared connection, whose `owner_user_id` is `null`). A client with strict
response schemas must accept them. `POST /v1/external-mail-authorizations` and
`POST /v1/external-mail-credentials` accept an optional `sharing` object (and the credentials route an
optional `connection_id`); a request without them behaves as before. These routes can now answer
`403 PERMISSION.DENIED` and `422 MAILBOX.ACCESS_INVALID`. `GET /v1/external-mail-connections` also
lists the shared connections the caller manages after their own, so it may return up to 110 items,
and the sync-runs, purge, and unbind routes accept a shared connection from whoever manages its
mailbox's members. No error code was added. The credentials route's body limit rises from 4 KiB
to 16 KiB to carry 100 members.

### High — Roll every API instance forward before anyone binds a team account

A sign-in started as shared on this version must be completed by this version. An older instance
would ignore the stored `sharing`, so a shared sign-in seals its verifier behind a marker the older
code cannot open: such a completion answers `404 MAILBOX.EXTERNAL_AUTHORIZATION_NOT_FOUND` before the
code is exchanged, and the admin signs in again once every instance runs this version. Nothing is
misbound, but shared binding is unreliable until the rollout completes. Rolling back the migration
deletes pending shared sign-ins and refuses while a shared connection exists.

### Medium — Display names count characters; shared purges need an owner or admin

Every mailbox display name (`POST /v1/mailboxes`, renames, `sharing.display_name`) is now limited to
120 characters, not 120 bytes, matching the column and the contract: multi-byte names up to 120
characters that were refused before are accepted. Purging a revoked shared connection's copies at
once (`POST /v1/external-mail-connections/{connection_id}/purges`) deletes its mailbox, so it is
reserved to owners and admins; a `manage` member gets `403 PERMISSION.DENIED`.

### Low — Migration `2026_12_07_090000_add_shared_external_mail` and a new limit

The migration adds `external_mail_connections.shared` and `bound_by_user_id` (backfilled from the
owner), a CHECK that a shared connection has no owner, a partial index, and
`external_mail_authorizations.sharing`; constant defaults rewrite no table. Its Down refuses while a
shared connection exists. `EXTERNAL_MAIL_MAX_SHARED_CONNECTIONS` (default 20, 1 to 100; a set but
invalid value stops startup) bounds the live shared connections of one organization; add it to your
environment if you template it.

## Unreleased — Mail connector acceptance fixes

### Medium — Restoring a revoked connection counts toward the limit of 10

Binding an account again whose connection the member revoked makes that connection live, so it now
answers `409 MAILBOX.EXTERNAL_CONNECTION_LIMIT` (and hands the grant back) while the member already
holds 10 live connections, on both `POST /v1/external-mail-authorizations/completions` and
`POST /v1/external-mail-credentials`. Reconnecting a live connection is unchanged. Bindings of one
member now run one at a time, so two at once never both pass the limit.

### Low — An out-of-range `backfill_days` is `MAILBOX.EXTERNAL_AUTHORIZATION_INVALID`

`POST /v1/external-mail-authorizations` and `POST /v1/external-mail-credentials` answer a
`backfill_days` outside 1 to 90 with `422 MAILBOX.EXTERNAL_AUTHORIZATION_INVALID`, as the contract
states, instead of `422 COMMON.VALIDATION_FAILED`.

### Medium — Run `mail:external:sync` where connectors are on

Nothing ran the sync worker before. `make dev` now starts it when `EXTERNAL_MAIL_PROVIDERS` is set,
and `deploy/self-host` passes the `EXTERNAL_MAIL_*` settings and `MAILBOX_SECRET_ENCRYPTION_KEY` and
adds the `external-mail-worker` service in the `external-mail` Compose profile. A deployment of your
own adds the worker as `api/docs/DEPLOYMENT.md` describes.

## Unreleased — Mail agent grants and the agent mail feed

A person can let an API key (an agent) receive one mailbox's new mail through a replayable feed,
read those messages (masked unless the grant says otherwise), and store reply drafts for review.
Contract: `contracts/MAILBOXES.md`, Agent Grants; `contracts/API_KEYS.md`. Plan:
`docs/plans/mail-agent-grants.plan.md`.

### Medium — New `mail:agent` scope, agent routes, and access event types

Three API-key routes need the new `mail:agent` scope: `GET /v1/agent-mail-events`,
`GET /v1/agent-mail-messages/{message_id}`, and `POST /v1/agent-mail-drafts`. A key with `*` holds
it too, but still reaches no mailbox without a grant. Five session routes manage grants and drafts
under `/v1/mailboxes/{mailbox_id}/agent-grants` and `/v1/mailboxes/{mailbox_id}/agent-drafts`, with
four new error codes (`MAILBOX.AGENT_GRANT_NOT_FOUND`, `MAILBOX.AGENT_GRANT_INVALID`,
`MAILBOX.AGENT_GRANT_LIMIT`, `MAILBOX.AGENT_GRANT_EXISTS`). The mailbox access history gains the
types `agent_granted` and `agent_revoked`; a client with a strict enum must accept them. Removing a
shared mailbox member, handing over a personal mailbox, a member leaving the organization, and
disconnecting a connected mailbox's account now also revoke the agent grants they affect (and delete
the mailbox's drafts where its mail becomes unreadable), in the same transaction. Deleting a mailbox,
including the end of a revoked connection's purge, deletes its agent grants, events, drafts, and
audit rows. A connected mailbox accepts read-only grants: `draft` is refused.

### Low — Migration `2026_12_05_090000_add_mail_agent_grants` and a prune command

The migration only creates `mail_agent_grants`, `mail_agent_events`, `mail_agent_audit`, and
`mail_agent_drafts`; it locks no existing table. Every newly stored inbound message reads the
mailbox's live grants (a partial index keeps this one cheap lookup) and, only when one matches,
writes its events under a per-organization transaction lock. Every
`mail:broadcast:work` pass deletes feed events older than `MAIL_AGENT_EVENT_RETENTION` (default
`720h`) and agent audit rows older than `MAIL_AGENT_AUDIT_RETENTION` (default `2160h`) in small
batches; `mail:agent-events:prune [--before=<RFC3339>]` deletes old events at once.
`MAIL_AGENT_READS_PER_MINUTE` (default 600) limits each key's agent requests. The mailbox
repository reads `api_keys` (never writes it) to check a key when a grant is issued and when it
decides which grants still receive mail.

## Unreleased — Mailbox origin: connected mailboxes and manager connection controls

A mailbox now has an `origin` (`zmail` or `connected`) beside its `type` (`personal` or `shared`).
The `external` type is gone: every external mailbox becomes `personal` + `connected`. Contract:
`contracts/MAILBOXES.md`, Access and Connection Directory. Plan: `docs/plans/mailbox-origin.plan.md`.

### High — `type` loses `external`; `Mailbox.origin` is required

`domain.MailboxTypeExternal` is removed; check `Mailbox.Connected()` (or `Origin ==
domain.MailboxOriginConnected`) instead. The HTTP `Mailbox` gains a required `origin`, and
`MailboxType` no longer lists `external`. A client that branched on `type === 'external'` must test
`origin === 'connected'`. The mailbox access history has five new event types (`connection_bound`,
`connection_reconnected`, `connection_revoked`, `connection_force_disconnected`,
`connection_revoked_on_leave`); a client with a strict enum must accept them.

### Medium — Managers no longer see members' connected accounts

The owner and admin roles grant nothing on a connected personal mailbox: it disappears from their
mailbox lists, the mailbox directory and its `mailbox_count`, the export, and the unified inbox, and
its routes answer them `404` (previously they saw it locked with `administer`). The organization's
mailbox limit counts `origin = 'zmail'` only. Managers use the new
`GET /v1/external-mail-connection-directory` (masked addresses) and
`DELETE /v1/external-mail-connection-directory/{connection_id}` (forced disconnect). A connected
mailbox never sends, never gets `organize`, never awaits a handover, and the handover routes refuse
it. `domain.ExternalMailRepository` gains `ListExternalMailConnectionDirectory`.

### Medium — Connected accounts: ownership, revoke side effects, and audit

Within one organization and connector an outside account belongs to one member while their
connection is live; a `revoked` connection of another member no longer blocks a new binder, whose
binding purges the old copies and mailbox at once (`copies_purged`, reason `rebound`). Any revoke
turns the connected mailbox's AI triage off and drops its queued messages, and triage skips a
connected mailbox whose connection is not active. Deleting a connected mailbox revokes its
connection first. A forced disconnect is also written to the organization audit log. Domain
routing, domain deletion, and operator mailbox counts ignore connected mailboxes.
`domain.MailboxRepository.ListMailboxes` and `domain.MailInboxRepository.ListMailboxAccessRows`
take the viewer's user id and drop other members' connected personal mailboxes in SQL;
`domain.MailTriageRepository` gains `StopMailboxTriage` and `domain.ExternalMailRepository` gains
`FindExternalMailConnectionByMailbox`. `CreateMailbox` ignores the limit for a connected mailbox.

### Low — Migration `2026_12_04_090000_add_mailbox_origin`

Adds `mailboxes.origin varchar(16) NOT NULL DEFAULT 'zmail'` (catalog only, no rewrite) with
`chk_mailboxes_origin`, converts `external` rows (soft-deleted ones included), restores
`chk_mailboxes_type` to `personal` and `shared`, and rebuilds `idx_mailboxes_address` as
`WHERE origin = 'zmail'`. mailboxes is bounded per organization, so the scans are short. Rolling back
turns connected personal mailboxes back into external ones and fails while a connected shared
mailbox exists.
## Unreleased — Mail connectors: sync runs, backoff, provider budget, and retention

The connector sync is now operable. Contract: `contracts/MAILBOXES.md`, External Mailboxes (Sync
Budget, Sync Runs, Retention Of Revoked Copies). Migration `2026_12_06_090000_add_external_mail_sync_ops`.

### High — Revoked external copies are deleted after 30 days

Revoking a connection (by its member, a manager, or a member leaving) now sets `revoked_at`, and the
mail worker (`mail:broadcast:work`) deletes the copies, the external mailbox, and the connection once
`EXTERNAL_MAIL_REVOKED_RETENTION` (default `720h`, at least `24h`, `90d` accepted; a value that does not
parse stops startup) has passed. The deletion runs there, not in `mail:external:sync`, whether or not
`EXTERNAL_MAIL_PROVIDERS` is set; `MailBroadcastDispatcher` gains
`PurgeRevokedExternalMail`. Connections revoked before the upgrade
start their retention at the migration, so their copies are deleted one retention after the upgrade;
raise the retention to keep them longer. Binding the
account again before the deadline cancels the deletion. `POST
/v1/external-mail-connections/:connection_id/purges` lets the member delete them at once
(`409 MAILBOX.EXTERNAL_CONNECTION_NOT_REVOKED` while the connection is bound). Each purge stores a
`copies_purged` access event on the deleted mailbox as an audit record; it is never listed.

### Medium — Failed fetches back off; passes are budgeted per provider

An `external.fetch_failed` fetch now retries after 2, 4, 8 ... minutes, at most an hour, with jitter,
instead of every two minutes. Each fetch has a deadline, `EXTERNAL_MAIL_FETCH_TIMEOUT` (default
`60s`); a fetch that hits it is `fetch_failed`. A pass takes due connections round-robin across
providers, at most `EXTERNAL_MAIL_PROVIDER_FETCHES_PER_PASS` (default 20) per provider. A connection
with more pages is fetched again at once for at most `EXTERNAL_MAIL_MAX_IMMEDIATE_PAGES` (default 20)
pages in a row, then waits `EXTERNAL_MAIL_MIN_FETCH_SPACING` (default `5s`) before each further page.
An `ExternalMailSource` must honor its context: a fetch that ignores cancellation still holds the pass
until it returns. `ExternalMailRepository.ClaimExternalMailConnections` takes a
`domain.ExternalMailClaim`, and the repository gains the `ExternalMailOpsRepository` methods; a fork
with its own implementation must add them.

### Low — Sync runs and metrics

Each fetch writes a row to `external_mail_sync_runs` (latest 50 per connection, 14 days), readable by
the connection's member through `GET /v1/external-mail-connections/:connection_id/sync-runs`. The
`external_mail.synced` and `external_mail.sync_failed` log events gain `outcome`, `latency_ms`,
`page_size`, and `more`, and Prometheus gains `zmail_external_mail_syncs_total{provider,outcome}`,
`zmail_external_mail_sync_seconds{provider}`, and `zmail_external_mail_copies_purged_total`.
## Unreleased — Mail connectors: binding, reconnecting, and open provider ids

External mailboxes can now be bound and reconnected through a provider-neutral connector registry,
and synced mail goes through the same post-store step as Zmail's own inbound mail. Contract:
`contracts/MAILBOXES.md`, External Mailboxes. Plan: `docs/plans/mail-connectors.plan.md`.

### Low — Outlook connector

`EXTERNAL_MAIL_PROVIDERS=outlook` with an Outlook OAuth client now syncs Outlook.com and
Microsoft 365 Inboxes through Microsoft Graph delta. The app registration needs the delegated
Graph permissions `Mail.Read`, `User.Read`, `offline_access`, `openid`, and `email`, and
`EXTERNAL_MAIL_REDIRECT_URL` as a Web redirect URI. A fork with its own Outlook source should
remove it or give its connector another id; the registry keeps the first connector per id.

### Medium — `source` and `provider` are connector ids, not a fixed list

`source` on message summaries and `provider` on connections were `gmail` or `outlook`; they are now
any id matching `^[a-z][a-z0-9_]{1,15}$` (`zmail` stays Zmail's own mail). A client with a strict
enum must accept any such id and render one it does not know generically. Three routes are new:
`GET /v1/external-mail-connectors`, `POST /v1/external-mail-authorizations`, and
`POST /v1/external-mail-authorizations/completions`, with seven `MAILBOX.EXTERNAL_*` error codes.
`EXTERNAL_MAIL_REDIRECT_URL` names the Web callback page.

### Medium — External mailboxes leave the delivery namespace; triage consent is the owner's

`FindMailboxByAddress` and the address directory ignore `external` mailboxes, so inbound delivery,
sending from an address, and address availability never resolve one. Only the owner of an
`external` mailbox may switch AI triage on for it, as for a personal mailbox; previously an
organization manager could. A fork that implements `ExternalMailSource` must adopt the new
`AuthURL(ExternalMailAuthRequest)` and `Exchange(ctx, ExternalMailCodeExchange)` signatures, which
carry the PKCE challenge and verifier.

### Medium — `ExternalMailSource.Fetch` takes a request and may page, rotate, or expire

`Fetch(ctx, ExternalMailFetchRequest)` replaces `Fetch(ctx, token, cursor)`. The request carries
the account address, the backfill window, and the sync time. The result may set `More` (the
connection is fetched again at once), `RefreshToken` (a rotated grant, saved with the page), and a
source may answer `ErrExternalMailCursorExpired` (the sync restarts from an empty cursor). Real
connectors register themselves with `registerExternalMailConnector` from their own file.
`EXTERNAL_MAIL_PROVIDERS` now accepts `gmail`, `outlook`, and `imap`; the OAuth connectors need
`EXTERNAL_MAIL_<PROVIDER>_CLIENT_ID`, `_CLIENT_SECRET`, and `EXTERNAL_MAIL_REDIRECT_URL`. Listing a
provider whose adapter is not compiled in enables nothing for it.

### Low — Migration `2026_12_03_090000_open_mail_connectors`

Replaces the provider and source CHECKs with the connector pattern (the source CHECK is added
`NOT VALID`, no scan), rebuilds `idx_mailboxes_address` as a partial index that skips external
mailboxes (mailboxes is bounded per organization), and creates `external_mail_authorizations`.
Rolling back fails while a connector other than `gmail` or `outlook`, or two external mailboxes with
one address, exist.

### Low — The Gmail connector is real

`EXTERNAL_MAIL_PROVIDERS=gmail` with `EXTERNAL_MAIL_GMAIL_CLIENT_ID` and
`EXTERNAL_MAIL_GMAIL_CLIENT_SECRET` now binds Gmail accounts through Google's consent page (scope
`gmail.readonly`, offline access) and syncs them over the Gmail API: a backfill page by page, then
history from the historyId recorded when the backfill started. Its Google OAuth application must list
`EXTERNAL_MAIL_REDIRECT_URL`. Only inbound mail is copied: drafts, spam, trash, and sent mail that is
not also in the inbox are skipped. Connections bound with `fake` keep a cursor the connector cannot
read; their first Gmail fetch starts the backfill over, without copies.

## Unreleased — Platform mail operations: broadcast content and its audit

Operators can read the sent text of organization broadcast messages, with a reason and an access
record stored first. Contract: `contracts/OPERATORS.md`, Broadcast Content. Plan:
`docs/plans/admin-mail-content.plan.md`.

### Medium — A content add-on on operator grants; no existing grant reads bodies

`platform_operators` gains `mail_content` (default `false`). It adds the new capability
`mail_content:read` to either scope; `full` does not include it. Grant it with
`fastbuild operator:grant <email> --scope=full,mail-content` or `--scope=mail-metrics,mail-content`.
A grant command now sets the whole grant, so re-running `operator:grant <email>` without
`,mail-content` removes content from a grant that had it. `operator:list` adds a CONTENT column;
grant audit metadata adds `mail_content`.

`GET`/`POST /v1/operator/session` may list `mail_content:read`. New routes (with the `mailbox` and
`organization` starters): `POST /v1/operator/outbound-messages/{organization_id}/{message_id}/content`
and `GET /v1/operator/content-access-audits`. Outbound log rows add `broadcast_id` (nullable). New
error code `OPERATOR.CONTENT_NOT_ELIGIBLE` (403); clients that switch exhaustively on `error_code`
should add it.

A fork that calls `domain.OperatorGrantStore.GrantOperator` now passes a `domain.OperatorAccess`
(scope plus content flag) instead of a `domain.OperatorScope`.

### Low — Operator content migrations

Run migrations:

- `2026_12_01_090000_add_platform_operator_mail_content` adds
  `platform_operators.mail_content boolean NOT NULL DEFAULT false`. The constant default is
  recorded in the catalog only (PostgreSQL 11+), so the table is not rewritten; the `ALTER` takes a
  brief `ACCESS EXCLUSIVE` lock on the grants table (a handful of rows) that blocks operator
  sign-in and operator requests for that moment only. Rolling back drops the column, which only
  removes content from grants.
- `2026_12_01_090100_create_mail_content_access_audits` creates `mail_content_access_audits` and
  its indexes. It only creates a new table and locks no existing one. Rolling back drops the table
  and every access record in it; export them first if they must be kept.

## Unreleased — Hot-path benchmarks and two query-plan fixes

Benchmarks for the unified inbox triage filter, external sources, operator mail metrics, platform
accounts, and registration codes, with the measured effect of the fixes below:
`docs/benchmarks/v2-hot-paths.md`.

### Low — Outbound time index for platform mail metrics, and building it beforehand

Run migrations: `2026_11_30_090000_add_mail_outbound_time_index` adds
`idx_mail_messages_outbound_time`, which the operator mail overview, per-organization counts, and
outbound log read instead of scanning all of `mail_messages`. Building it holds the write lock on
`mail_messages`; on a large installation build it first, outside a transaction, as a role that
owns `mail_messages`, and the migration then skips it:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_outbound_time
  ON mail_messages (created_at, id) INCLUDE (mailbox_id, status, source)
  WHERE direction = 'outbound';
```

If the `CONCURRENTLY` build fails, drop the invalid index
(`DROP INDEX CONCURRENTLY idx_mail_messages_outbound_time;`) and build it again before migrating.
Down drops the index and loses nothing. Because the index includes `source`, rolling back
`2026_11_28_090000_add_external_mail` needs this migration rolled back first, as the migrator's
reverse order already does.

The unified inbox triage filter (`triage=`) now reads each mailbox's results from the existing
`idx_mail_triage_results`; no schema change. A fork that changed `inboxFilters` should move its
triage condition to `inboxTriageFilter`.

## Unreleased — Platform mail operations (metrics and outbound log)

Read-only platform mail metrics for the Admin Console, behind a new operator grant scope.
Contract: `contracts/OPERATORS.md`, Operators and Mail Metrics. Plan:
`docs/plans/admin-mail-operations.plan.md`.

### Medium — Operator grants have a scope; organization reads accept metrics-only grants

`platform_operators` gains `scope` (`full` or `mail_metrics`). Every existing grant becomes `full`
and keeps exactly what it allowed. `fastbuild operator:grant <email>` still grants `full`;
`--scope=mail-metrics` grants only the read-only mail metrics, the outbound log, and the operator
organization reads (`GET /v1/operator/organizations`, `/:id`, `/:id/members`). Granting another
scope to an existing operator changes the scope. `operator:list` adds a SCOPE column.

`GET`/`POST /v1/operator/session` add `capabilities`. A session whose grant does not cover a route
gets `403 OPERATOR.CAPABILITY_REQUIRED` (new code) instead of `OPERATOR.FORBIDDEN`; a client that
signs out on `OPERATOR.FORBIDDEN` should stay signed in on the new code. A fork that calls
`domain.OperatorGrantStore.GrantOperator` must pass a scope and read a `domain.OperatorGrantChange`.

New routes (with the `mailbox` and `organization` starters): `GET /v1/operator/mail-metrics`,
`GET /v1/operator/mail-metrics/organizations`, `GET /v1/operator/outbound-messages`. They never
return message bodies.

### Low — Operator scope migration

Run migrations: `2026_11_29_090000_add_platform_operator_scope` adds
`platform_operators.scope varchar(16) NOT NULL DEFAULT 'full'` and the CHECK
`platform_operators_scope_check`. The constant default is recorded in the catalog only (PostgreSQL
11+), so the table is not rewritten; adding the CHECK scans the grants table, which holds a handful
of rows, under a brief `ACCESS EXCLUSIVE` lock that blocks operator sign-in and operator requests
for that moment only. No other table is locked. Rolling back deletes every `mail_metrics` grant
first, because without the column it would read as a full grant; re-grant them after rolling forward.

## Unreleased — External mailboxes (offline part)

Read-only external mailboxes: the data model, the sync worker, message `source`, and two connection
routes. Binding (the Gmail and Outlook OAuth flow) does not exist yet, and nothing changes until an
operator sets `EXTERNAL_MAIL_PROVIDERS`. Contract: `contracts/MAILBOXES.md`, External Mailboxes.

### Medium — Message summaries carry `source`; mailboxes may be `external`

Every message summary (mailbox listings, the log, unified inbox rows, the detail) gains a required
`source`: `zmail`, `gmail`, or `outlook`. Existing mail is `zmail`. `Mailbox.type` and directory rows
may now be `external`; create, directory filters, and export still accept `personal` and `shared`
only. A client with a strict schema must accept both. A fork that builds `domain.MailboxAccessFor`
results by hand should note that an `external` mailbox gives its owner `view` and `see_history` only,
and that `send()` refuses one whatever the access says.

New error code: `MAILBOX.EXTERNAL_CONNECTION_NOT_FOUND` (`404`), which both
`/v1/external-mail-connections` routes answer while `EXTERNAL_MAIL_PROVIDERS` is empty.

### Low — External mail migration, and building its index beforehand

Run migrations: `2026_11_28_090000_add_external_mail` allows `mailboxes.type = 'external'`, adds
`mail_messages.source varchar(16) NOT NULL DEFAULT 'zmail'` and nullable `mail_messages.external_id`,
creates the partial unique index `idx_mail_messages_external (mailbox_id, external_id) WHERE
external_id IS NOT NULL`, and creates `external_mail_connections`. What it locks:

- `mail_messages` columns: a constant default and a nullable column are recorded in the catalog only
  (PostgreSQL 11+, including 18), so the table is not rewritten; the `ACCESS EXCLUSIVE` lock is held
  only for that catalog change. The `source` CHECK is added `NOT VALID`, so no row is scanned; every
  existing row takes the default `zmail`.
- `mailboxes`: the type CHECK is replaced, which scans `mailboxes` under its lock; the table is small
  (bounded per organization).
- The unique index reads all of `mail_messages` while holding the write lock. A large installation
  builds it first, outside a transaction, then migrates; `IF NOT EXISTS` makes the migration skip it:

```sql
ALTER TABLE mail_messages ADD COLUMN IF NOT EXISTS external_id varchar(255);
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_external
  ON mail_messages (mailbox_id, external_id) WHERE external_id IS NOT NULL;
```

If the `CONCURRENTLY` build fails, drop the invalid index
(`DROP INDEX CONCURRENTLY idx_mail_messages_external;`) and build it again before migrating.
Rolling the migration back fails while any `external` mailbox row exists (including soft-deleted
ones); delete those rows first.

### Low — New setting and worker, off by default

`EXTERNAL_MAIL_PROVIDERS` (default empty) lists the enabled sources. Only `fake` exists yet: it
serves scripted mail from memory for tests and local demos, and `APP_ENV=production` refuses to
start with it; `gmail` and `outlook` are refused until their sources exist. A non-empty list needs
`MAILBOX_SECRET_ENCRYPTION_KEY` (32+ characters), which seals refresh tokens. The new command
`mail:external:sync [--batch=20] [--poll=30s] [--once]` polls each active connection at most every
two minutes; with the list empty it logs `external_mail.worker_disabled` and exits 0, so it is not
added to Compose yet.

## Unreleased — Registration email codes

Self-registration now proves that the person reads the email address: `POST /v1/register/email-codes`
mails a 6-digit code, and `POST /v1/register` takes it as `email_code`. Contract:
`contracts/AUTHENTICATION.md`, Registration Email Codes.

### High — Registration requires an email code and a working system mailer by default

`AUTH_REGISTRATION_EMAIL_CODE_REQUIRED` defaults to `true`. With registration open, a client that
calls `POST /v1/register` without `email_code` now gets `400 AUTH.REGISTRATION_EMAIL_CODE_REQUIRED`,
and the code only arrives through the system mailer (`MAIL_PROVIDER`, `MAIL_FROM`, and its key). An
open instance without a mailer can register nobody; it logs `user.registration_email_code_mailer_missing`
at startup. Default `true` is the safe choice: open registration without proof of email lets anyone
claim any address. Act on one of:

- Configure the system mailer and update every registration client to request a code first. The
  Web console does this already; its `POST /api/auth/register` now requires `code`.
- Set `AUTH_REGISTRATION_EMAIL_CODE_REQUIRED=false` where no mail can be sent, such as local
  development, test harnesses, and processes that create accounts out of band.
  `deploy/self-host/create-user.sh` and `api/tests/kest/run_local.sh` already do.

New error codes: `AUTH.REGISTRATION_EMAIL_CODE_REQUIRED`, `AUTH.REGISTRATION_EMAIL_CODE_INVALID`,
and `AUTH.REGISTRATION_EMAIL_CODE_EXPIRED` (all `400`). Production adds the
`AUTH_RATE_LIMIT_REGISTER_EMAIL_CODE_*` quotas (10 per IP and 5 per address per hour by default).
A fork that implements `user.UserMailer` or `user.AuthService` adds `SendRegistrationCodeEmail` and
`RequestRegistrationEmailCode`.

### Low — One new table for registration codes

Run migrations: `2026_11_27_090000_create_registration_email_codes` creates
`registration_email_codes`. It only creates a new table and its index, so it locks nothing
existing.

## Unreleased — AI triage (offline part)

### Low — Two new tables and a mailbox switch for AI triage

Run migrations: `2026_11_26_090000_add_mail_triage` creates `mail_triage` (one row per inbound
message queued for or given a triage result) and `mail_triage_settings` (one row per organization),
and adds `mailboxes.ai_triage_enabled boolean NOT NULL DEFAULT false`. The new tables lock nothing
existing; the column has a constant default, which PostgreSQL 11+ records in the catalog only, so
`mailboxes` is not rewritten. Rolling back `2026_11_22_090000_add_mail_roles` now needs this
migration rolled back first.

Nothing changes until an operator opts in: `AI_TRIAGE_PROVIDER` defaults to `disabled`, and every
organization and mailbox switch defaults off. `AI_TRIAGE_PROVIDER=fake` is for tests and local
demos and refuses to start with `APP_ENV=production`. Results are written by a new worker,
`fastbuild mail:triage:work --batch=20 --poll=5s`; run it only once a provider is configured.

## Unreleased — Shared mailbox administration

Organization owners and admins get an admin area in the Web console with a shared-mailbox page:
`GET /v1/mailbox-directory`, `PUT /v1/mailboxes/:mailbox_id` (rename), `POST /v1/mailbox-imports`,
and `GET /v1/mailbox-exports`. Contract: `contracts/MAILBOXES.md`, Mailbox Directory and Import And
Export.

### Medium — The per-organization mailbox limit is configurable

`MAILBOX_MAX_PER_ORGANIZATION` (default `50`, valid `1` to `5000`) replaces the fixed limit of 50;
anything outside the range fails startup. `domain.MaxMailboxesPerOrganization` is gone: a fork that
bounded a query by it uses `domain.MailboxesPerOrganizationCeiling` (5000), and a fork that checked
the limit reads `Service.MaxMailboxes()`. Lowering the value below an organization's count keeps its
mailboxes; only new creates and import rows answer `409 MAILBOX.LIMIT_REACHED`.
`GET /v1/mailboxes` may now return up to 5000 items, and `scope=usable` narrows it to the caller's own
mailboxes; the Web workspace uses that scope.

### Medium — The migration locks `mail_messages` while it builds the directory index

Run migrations: `2026_11_25_090000_add_mailbox_directory_index` adds
`idx_mail_messages_mailbox_send_attempted`, a partial B-tree index on
`(mailbox_id, send_lane, send_attempted_at)` for outbound mail, which the directory's per-mailbox send
counts read. It is built inside the migration's transaction, so on a large `mail_messages` table it
blocks inbound delivery and sends until the build ends.

A large installation builds the index beforehand, without blocking writes, and the migration then
skips it. Run this before the migration, outside a transaction, as a role that owns `mail_messages`:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_mailbox_send_attempted
  ON mail_messages (mailbox_id, send_lane, send_attempted_at)
  WHERE direction = 'outbound';
```

If the `CONCURRENTLY` build fails, drop the invalid index
(`DROP INDEX CONCURRENTLY idx_mail_messages_mailbox_send_attempted;`) and build it again before
migrating. Down drops the index and loses nothing.

## Unreleased — Platform account ledger

### Low — Two new tables for platform accounts

Run migrations: `2026_11_25_120000_create_platform_accounts` creates `platform_accounts` and
`platform_account_events` for the platform account ledger and owner handover
(`/v1/platform-accounts`, `/v1/platform-account-handovers`; see `contracts/MAILBOXES.md`, Platform
Accounts). It only creates new tables and their indexes, so it takes no lock on an existing table
and needs no preparation on a large installation. Its foreign keys reference `organizations`,
`mail_roles`, `mailboxes`, and `users`; rolling back `2026_11_22_090000_add_mail_roles` now needs
this migration rolled back first.

## Unreleased — Unread count index

### Medium — The migration locks `mail_messages` while it builds the unread index

Run migrations: `2026_11_24_090000_add_mail_unread_index` adds `idx_mail_messages_unread`, a partial
B-tree index on `(mailbox_id, id) INCLUDE (created_at)` for inbound Inbox mail. Unread counts (the
mailbox list and the unified inbox sidebar) read it instead of scanning all of `mail_messages`, so
they no longer slow down as other mailboxes and organizations grow. It is built inside the
migration's transaction, so on a large `mail_messages` table it blocks inbound delivery and sends
until the build ends.

A large installation builds the index beforehand, without blocking writes, and the migration then
skips it. Run this before the migration, outside a transaction, as a role that owns `mail_messages`:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_unread
  ON mail_messages (mailbox_id, id) INCLUDE (created_at)
  WHERE direction = 'inbound' AND placement = 'default';
```

If the `CONCURRENTLY` build fails, drop the invalid index
(`DROP INDEX CONCURRENTLY idx_mail_messages_unread;`) and build it again before migrating.

## Unreleased — Transactional mail

Backend services can send one-off messages such as verification codes and password resets through
`POST /v1/transactional-messages`, from transactional templates, with live and test API keys,
simulator addresses, a suppression list, and a separate send lane. The feature is off until
`MAILBOX_TRANSACTIONAL_ENABLED=true`. Contract: `contracts/MAILBOXES.md`, Transactional Mail.

### High — Five migrations, three with a rollback cost

Run migrations. They apply in this order; roll back in reverse:

| Migration | Change | Rollback (Down) cost |
|---|---|---|
| `2026_11_23_080000_add_send_lanes` | Adds `mail_messages.send_lane`, marks every message a broadcast recipient points at as `broadcast`, and replaces `idx_mail_messages_send_attempted` with `idx_mail_messages_lane_attempted` | None: drops the column and restores the old index; older code counts one shared limit again |
| `2026_11_23_090000_add_api_key_mode` (apikey starter) | Adds `api_keys.mode` (`varchar(8)`, default `live`, checked to `live` or `test`); existing keys become `live` | **Test keys are revoked.** Down runs `UPDATE api_keys SET revoked_at = now(), updated_at = now() WHERE mode = 'test' AND revoked_at IS NULL` before dropping the column, because older code treats every key as live and a surviving test key would send real mail. Re-applying Up does not restore them; issue new test keys |
| `2026_11_23_100000_add_transactional_templates` | Adds `kind`, `template_key`, `from_address`, `from_name`, and `variable_definitions` to `mail_templates`, the unique index `mail_templates_key_idx`, and a check tying the fields to the kind; existing templates become `standard` | **Transactional templates are deleted**: Down runs `DELETE FROM mail_templates WHERE kind = 'transactional'` before dropping the columns |
| `2026_11_23_110000_create_transactional_messages` | Adds `transactional_messages` and `transactional_message_events` | **Up to 30 days of transactional records are lost**: Down drops both tables |
| `2026_11_23_120000_create_mail_suppressions` | Adds `mail_suppressions` and fills it from contacts suppressed with reason `bounced` or `complained` (lowercased, source `backfill`) | The suppression list is lost; contacts keep their own status |

### High — New configuration; the encryption key needs its own handling

| Variable | Default | Meaning |
|---|---|---|
| `MAILBOX_TRANSACTIONAL_ENABLED` | `false` | Accept transactional messages; when `false`, new requests answer `503 MAILBOX.TRANSACTIONAL_DISABLED` and the worker still sends stored ones |
| `MAILBOX_SECRET_ENCRYPTION_KEY` | empty | At least 32 characters, required when enabled or startup fails. Encrypts content while a message waits and keys the idempotency fingerprints. Same value on every API replica and worker; keep it apart from database backups |
| `MAILBOX_DAILY_BROADCAST_LIMIT`, `MAILBOX_DAILY_TRANSACTIONAL_LIMIT` | value of `MAILBOX_DAILY_SEND_LIMIT` | Per-organization 24-hour lane limits, 1 to 100000 (see the send lanes entry below) |
| `MAILBOX_SIMULATOR_DOMAIN` | `test.zmail.im` | `delivered@`, `bounced@`, `soft-bounced@`, `complained@`, and `suppressed@` (optional `+tag`) on it are simulated, never sent |
| `MAILBOX_TRANSACTIONAL_RECIPIENT_PER_MINUTE` | `3` | Sends of one template to one recipient per organization and mode per minute (1 to 1000) |
| `MAILBOX_TRANSACTIONAL_KEY_PER_SECOND` | `20` | Sends per API key per second (1 to 10000) |

The rate limits use the shared rate-limit store: with more than one API replica set
`RATE_LIMIT_STORE=postgres`. Run `fastbuild mail:broadcast:work` wherever the API runs; it also
retries, expires, and purges transactional messages.

To rotate `MAILBOX_SECRET_ENCRYPTION_KEY`: (1) set `MAILBOX_TRANSACTIONAL_ENABLED=false` and roll out,
keeping the old key so the worker can drain; (2) wait until
`SELECT count(*) FROM transactional_messages WHERE status = 'queued'` is 0 (lane waits expire within
an hour); (3) set the new key everywhere, re-enable, and roll out. A message still queued under the
old key fails with `send.payload_unavailable`, and for 24 hours a request repeating an
`Idempotency-Key` from before the rotation answers `409 MAILBOX.IDEMPOTENCY_CONFLICT`. Details:
`api/docs/DEPLOYMENT.md`, Transactional Mail.

### Medium — The send limit is split into three lanes

The single per-organization send limit is replaced by three lanes, each counted separately over a
rolling 24 hours by provider-call start, failed attempts included:

- `personal` (`MAILBOX_DAILY_SEND_LIMIT`, default `200`): console sends, replies,
  `POST /v1/outbound-mail-messages`, and template test sends. Full → the message waits, as before.
- `broadcast` (`MAILBOX_DAILY_BROADCAST_LIMIT`): each broadcast recipient. Full → the broadcast
  pauses with `stop_reason` `send_limit_reached`, as before.
- `transactional` (`MAILBOX_DAILY_TRANSACTIONAL_LIMIT`): live, non-simulated transactional
  messages. Full → the message waits with `queued_reason` `send_limit`; once as many wait as the
  lane allows, `429 MAILBOX.SEND_LIMIT_REACHED`; a message waiting more than 1 hour fails with
  `send.expired`.

The two new limits take the value of `MAILBOX_DAILY_SEND_LIMIT` when unset or `0`. The defaults
keep the personal and broadcast lanes at least as large as the shared limit was, so no organization
gets less room. Because lanes no longer share the room, an organization's theoretical maximum per
24 hours is the sum of the three (triple the old limit with the defaults): set
`MAILBOX_DAILY_BROADCAST_LIMIT` and `MAILBOX_DAILY_TRANSACTIONAL_LIMIT` so the total stays within
the Cloudflare account's sending limit.

`GET /v1/mailbox-domains` adds `daily_broadcast_limit` and `daily_transactional_limit`;
`daily_send_limit` now means the personal lane. In Go, `domain.MailboxRepository.CountOutboundSince`
takes a `domain.SendLane`, and `LeaseWaitingSends` counts only personal attempts.

### Medium — API keys are live or test; scoped routes refuse test keys

Every API key has an immutable `mode`: `live` (the default) or `test`. `POST /v1/api-keys`
accepts an optional `mode`; key responses add `mode`, so clients that validate responses strictly
must accept it. Test keys are issued with the `fastbuild_test_` prefix and never send mail.
`apikey.RequireScopes` now also answers `403 PERMISSION.DENIED` for a valid test key; a route that
supports test keys declares it with `apikey.RequireScopesAllowingTest` and reads the mode with
`apikey.APIKeyModeFromContext`. Fork routes that authenticate API keys without `RequireScopes`
must check the mode themselves. `domain.APIKey` gains `Mode`. The new scope `mail:transactional`
neither includes nor is included by `mail:send`; `*` grants both.

### Medium — Templates have a kind; template writes take the viewer

Templates gain `kind` (`standard`, the default, or `transactional`). A transactional template has
a `key` unique in its organization, a sender (`from_address` on a verified domain of the
organization, or the instance `MAILBOX_DOMAIN` with the `log` provider, and an optional
`from_name`), and `variable_definitions`. Only owners and admins write transactional templates.
Mailbox sends, template tests, and broadcasts (create, update, send) refuse a transactional
template with `422 MAILBOX.TEMPLATE_KIND_MISMATCH`; `DELETE /v1/mail-domains/{id}` answers
`409 MAILBOX.DOMAIN_IN_USE` while a transactional template sends from the domain.
`GET /v1/mail-templates` accepts `?kind=`. Template responses add `kind`, `key`, `from`, and
`variable_definitions`; clients that validate responses strictly must accept them. In Go,
`Service.CreateTemplate`, `UpdateTemplate`, and `DeleteTemplate` take a
`domain.OrganizationContext` instead of IDs; `ListTemplates` and
`domain.MailTemplateRepository.ListTemplates` take a `domain.MailTemplateKind` (empty lists all);
the repository adds `FindTemplateByKey`.

### Medium — Deploy the API before the web app

The web app requires `mode` on every API key; `kind`, `key`, `from`, and `variable_definitions` on
every template; and `daily_broadcast_limit`, `daily_transactional_limit`, `transactional_enabled`,
`transactional_recipient_limit_per_minute`, `transactional_key_limit_per_second`, and
`simulator_domain` on every `GET /v1/mailbox-domains` item. It validates these responses strictly,
so every mail page (and the API key and developer pages) fails to load against an API that does
not send them yet.

### Low — New routes, webhook events, and repository seams

New routes: `POST /v1/transactional-messages` and `GET /v1/transactional-messages/{id}` (API key,
`mail:transactional`, test keys accepted), `GET /v1/transactional-mail-log`,
`GET /v1/transactional-mail-log/{id}`, `POST /v1/transactional-test-sends`,
`GET /v1/mail-send-lanes`, and `GET`/`DELETE /v1/mail-suppressions`. Webhook subscribers can receive
the transactional `email.*` events listed in `contracts/MAILBOXES.md`. In Go, the mailbox repository
implements the new `domain.TransactionalMailRepository`. Observability adds the
`transactional_message.*` log events and `zmail_transactional_*` metrics listed in
`api/docs/OBSERVABILITY.md`.

## Unreleased — Unified inbox

### Medium — The migration locks `mail_messages` while it builds the inbox index

Run migrations: `2026_11_22_090100_add_mail_inbox_index` adds `idx_mail_messages_inbox_time`, a
B-tree index on `(mailbox_id, direction, created_at DESC, id DESC)` that the unified inbox reads.
It is built inside the migration's transaction, so on a large `mail_messages` table it blocks
inbound delivery and sends until the build ends.

A large installation builds the index beforehand, without blocking writes, and the migration then
skips it (it creates the index with `IF NOT EXISTS`). Run this before the migration, outside a
transaction, as a role that owns `mail_messages`:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_inbox_time
  ON mail_messages (mailbox_id, direction, created_at DESC, id DESC);
```

If the `CONCURRENTLY` build fails, it leaves an invalid index of that name, which the migration
would then skip; drop it (`DROP INDEX CONCURRENTLY idx_mail_messages_inbox_time;`) and build it
again before migrating.

## Unreleased — Mailbox organize

### High — `DELETE` on a message moves it to the trash

`DELETE /v1/mailboxes/:mailbox_id/messages/:message_id` no longer erases a message. The first call
moves it to the trash (`placement: "trash"`, `trashed_at` set; needs `send`), and the message stays
there for 30 days unless it is restored. Only a message that is already in the trash is deleted for
good by `DELETE` (needs `organize`), and `POST /v1/mailboxes/:mailbox_id/trash-purges` empties the
whole trash (needs `organize`). Code that used `DELETE` to erase mail, for retention or privacy,
calls it twice or empties the trash afterwards. Trashing a message that waits for the send limit
cancels its send (`failed`, `send.canceled`); restoring it does not send it.

`organize` is a new flag in `access`: the owner of a personal mailbox and `manage` members of a
shared one have it. Organization owners and admins do not get it from their role.

### High — Run `mail:broadcast:work` to purge the trash

`fastbuild mail:broadcast:work` now also deletes trash older than 30 days, with what is left of each
batch after waiting sends and broadcast recipients. Without the worker, the trash is never purged.
Run it wherever the API runs, as `api/docs/DEPLOYMENT.md` describes, even if no broadcasts are sent.

### High — The migration needs `pg_trgm` and locks `mail_messages` while it builds indexes

Run migrations: `2026_11_21_090000_add_mail_organize` adds placements, folders, labels, stars, and
threading columns, and `2026_11_21_090100_backfill_mail_threads` threads the existing mail. The
first one:

- runs `CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public`. The migration role needs the
  CREATE privilege on the database (`pg_trgm` is a trusted extension from PostgreSQL 13), or an
  operator with the rights creates the extension beforehand. On managed PostgreSQL, allow the
  extension first if the provider lists extensions.
- builds six trigram GIN indexes, including one on `text_body`, inside the migration's single
  transaction. On a large `mail_messages` table this blocks inbound delivery and sends until the
  build ends.

A large installation builds the trigram indexes beforehand, without blocking writes, and the
migration then skips them (it creates each one with `IF NOT EXISTS`). Run this before the migration,
outside a transaction (each `CONCURRENTLY` statement on its own), as a role that may create the
extension and owns `mail_messages`:

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_trgm_subject
  ON mail_messages USING gin (subject public.gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_trgm_from_address
  ON mail_messages USING gin (from_address public.gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_trgm_from_name
  ON mail_messages USING gin (from_name public.gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_trgm_to_addresses
  ON mail_messages USING gin (to_addresses public.gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_trgm_cc_addresses
  ON mail_messages USING gin (cc_addresses public.gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mail_messages_trgm_text_body
  ON mail_messages USING gin (text_body public.gin_trgm_ops);
```

If a `CONCURRENTLY` build fails, it leaves an invalid index of that name, which the migration would
then skip; drop it (`DROP INDEX CONCURRENTLY idx_mail_messages_trgm_<column>;`) and build it again
before migrating. The other new indexes (`idx_mail_messages_threads`, `_rfc_message_id`, `_trash`,
`_folder`) are on columns the migration adds, so they are built inside it; they are B-tree indexes
and build much faster than the trigram ones.

### Medium — `unread_count` counts only the Inbox

A mailbox's `unread_count` is the number of inbound messages in the `default` placement (the Inbox)
that the caller has not read. Archived messages, messages in a folder, and messages in the trash no
longer count. `GET /v1/mailboxes/:mailbox_id/message-counts` gives the unread counts of the other
placements and folders and the starred count.

### Medium — Deploy the API before the web app

The web app requires `placement`, `folder_id`, `label_ids`, `starred`, `thread_id`, and
`trashed_at` on every message and `access.organize` on every mailbox, and fails to read message lists
and mailboxes from an API that does not send them yet.

### Low — Search in Chinese and other non-Latin scripts depends on the database locale

`pg_trgm` takes trigrams from non-ASCII text only when the database's `LC_CTYPE` classifies those
characters as letters (for example `en_US.UTF-8` or `C.UTF-8`). Under the `C` locale such searches
cannot use the trigram indexes and a large mailbox can answer `422 MAILBOX.SEARCH_TOO_BROAD`.

## Unreleased — Queued sends at the send limit

### High — A send at the limit answers `202` and waits instead of `429`

Run migrations: `2026_11_20_090000_add_send_queue` adds `queued_reason`, `send_attempted_at`, and
`send_lease_until` to `mail_messages` and backfills `send_attempted_at` for outbound mail. When the
organization's rolling 24-hour limit is full, `POST /v1/mailboxes/:mailbox_id/messages`,
`POST /v1/outbound-mail-messages`, and `POST /v1/mail-templates/:template_id/tests` store the
message as `queued` with `queued_reason: "send_limit"` and answer `202`; `429
MAILBOX.SEND_LIMIT_REACHED` now means as many messages already wait as the limit. Run
`fastbuild mail:broadcast:work` wherever the API sends mail: it sends waiting messages too. Message
responses gain `queued_reason`.

Deploy the API before the web app: the web app requires `queued_reason` on every message and fails
to read message lists from an API that does not send it yet.

## Unreleased — Managed zones

### Medium — Self-serve domains need a wider token and a zone worker

Run migrations: `2026_11_19_100000_create_mail_zones` adds `mail_zones` and the
`mail_domains.mail_zone_id` and `mail_domains.capability` columns. With
`MAILBOX_CUSTOM_DOMAINS_ENABLED=true`, a domain whose apex is not in the Cloudflare account now gets
a managed zone that Zmail creates, instead of `422 MAILBOX.DOMAIN_ZONE_NOT_FOUND`. Before enabling
or keeping the feature on:

- Widen `MAILBOX_CLOUDFLARE_API_TOKEN`: add **Account → Zone: Edit** to DNS Edit, Zone Settings
  Edit, Email Routing Rules Edit, and Email Sending Edit, and set its zone resources to all zones of
  the account. Advice to scope the token to selected zones no longer applies; keep zones
  organizations must not use in a separate Cloudflare account.
- Run one more worker of the API image: `mail:zone:work --poll=10m --batch=100`. Docker Compose
  installs get it as the `mail-zone-worker` service in `deploy/self-host/compose.yaml`.
- `MAILBOX_MAX_ZONES_PER_ORGANIZATION` bounds the managed zones per organization (default 3,
  1 to 20).

[docs/runbooks/self-serve-domain-acceptance.md](docs/runbooks/self-serve-domain-acceptance.md)
covers these steps for existing deployments and a real end-to-end check.

## Unreleased — Organization domains

### Medium — New migration for connected domains

Run migrations: `2026_11_17_150000_create_mail_domains` adds an empty `mail_domains` table and
`mailboxes.routing_rule_id`. Nothing changes until `MAILBOX_CUSTOM_DOMAINS_ENABLED=true`, which also
needs `MAILBOX_CLOUDFLARE_EMAIL_WORKER` and a token with Zone Read, DNS Edit, Zone Settings Edit,
Email Routing Rules Edit, and Email Sending Edit; managed zones (above) widen it further.

### Medium — Broadcasts gain a paused status and owner-only controls

Run migrations: `2026_11_17_160000_add_broadcast_safety` adds columns to `mail_broadcasts` and
`mail_broadcast_recipients` and allows the status `paused`. Clients that list broadcast statuses
add `paused`. Members can no longer send or cancel a broadcast (`403 PERMISSION.DENIED`); owners
and admins can.

### Low — `GET /v1/mailbox-domains` items gain `kind` and `custom_domains_enabled`

Clients that assumed exactly one item should take the item with `kind: "shared"` as the instance
domain.

## v0.27.0 — Zmail campaigns and self-hosting

### Medium — Four new mailbox migrations

Run migrations: `2026_11_17_110000_create_mail_attachments`,
`2026_11_17_120000_create_mail_templates`, `2026_11_17_130000_create_mail_contacts`, and
`2026_11_17_140000_create_mail_broadcasts` add empty tables. Existing mail is unchanged.

### Medium — Broadcasts need a public URL and a worker

Set `MAILBOX_PUBLIC_URL` to the console's public origin (https in production) and run
`mail:broadcast:work` next to the API, as `api/docs/DEPLOYMENT.md` describes. Without the URL and the
inbound secret, `broadcasts_enabled` stays `false` and the broadcast routes refuse to send.

### Low — Registration can be closed

`AUTH_REGISTRATION_ENABLED` defaults to open. A deployment that should not accept sign-ups sets it
to `false` and creates accounts with `deploy/self-host/create-user.sh` or an equivalent operator-only
process.

## v0.26.0 — Admin deployment, route boundaries, and observability

### Medium — Web devtools routes are off in production

`/styleguide` and `/i18n-test` now return 404 in production builds. A deployment that relied on
them sets `NEXT_PUBLIC_DEVTOOLS_ENABLED=true` at build time; development builds keep them on. A
fork that removed these routes can leave the flag unset.

### Low — Database metrics replace the unused connection gauges

With `METRICS_ENABLED=true`, `database.NewDB` installs the query metrics plugin and pool collector.
The never-recorded `SetDBConnections` gauges are removed; dashboards should read the new `db_*`
pool series in `api/docs/OBSERVABILITY.md`. Worker processes now export spans when tracing is
configured, so size the collector for them.

### Low — Admin list pages use `DataTable` and `Pagination`

`admin/src/components/layout/pager.tsx` and the `users.page`, `users.previous`, and `users.next`
keys are removed; use `@/components/ui/pagination` and the `common.*` keys. Custom list pages can
adopt `@/components/ui/data-table`.

### Low — Admin Console deployment and weekly CI

The Admin Console now ships `admin/Dockerfile` and `deploy/kubernetes/base/admin.yaml`; a fork that
hosts it elsewhere can ignore them, and one that deploys it sets `OPERATOR_ALLOWED_ORIGINS` as in
`admin/docs/DEPLOYMENT.md`. Scheduled workflows run weekly and draft pull requests skip CI; forks
that want nightly runs restore the `cron` lines.

## v0.25.0 — Plugin registry, lifecycle, and templates

### Scheduled — `plugin:list` becomes `command:list`

`plugin:list` lists external commands (`fastbuild-<name>` executables on `PATH`); the name now
belongs to registry plugins. Use `command:list`; the alias will be removed in a later minor release.

### Medium — New core migration for shared rate limiting

Run migrations: `2026_10_11_000000_create_rate_limit_buckets_table` creates an empty UNLOGGED table
for every starter selection. Nothing changes until `RATE_LIMIT_STORE=postgres` (which needs
`DB_ENABLED=true`); then size `DB_MAX_OPEN_CONNS` for one extra round trip per rate-limited request.
Code that calls `user.NewAuthAbuseGuard(cfg)` directly passes a `*ratelimit.Stores` (nil keeps the
process-local stores); regenerate Wire.

### Low — Slot markers in core files

`api/internal/infra/config/starters.go`, `api/internal/starter/defaults.go`, several Web files, and
both theme entry stylesheets now carry `fastbuild:slot` comments. Keep them: `plugin:add`,
`plugin:remove`, and `make:module` insert and remove lines there. If a merge drops one,
`plugin:slots` lists where it belongs.

### Low — Admin tokens moved to `tokens.css`

Custom Admin token edits in `admin/src/styles/globals.css` belong in
`admin/src/styles/tokens.css`, which `globals.css` imports before the `admin.theme` slot.

### Low — Plugin error codes live in their module

Error codes declared in `api/internal/modules/<name>/errors.go` count as API codes for the
error-contract check, and browser code lists no longer need codes owned by such modules. Add
`x-error-codes` to a contract fragment that introduces codes.

## v0.24.0 — Renamed to FastBuild; audit offset pages removed

### High — Luas is now FastBuild

The project moved to `fastagi/fastbuild` and every identifier changed with the name. GitHub
redirects the old repository URL, but code and configuration must use the new names:

| Area | Before | After |
|---|---|---|
| Go module | `github.com/zgiai/luas/api` | `github.com/fastagi/zmail/api` |
| CLI and image binary | `luas`, `/app/luas` | `fastbuild`, `/app/fastbuild` |
| Environment variable prefix | `LUAS_` (for example `LUAS_ENV_FILE`) | `FASTBUILD_` |
| Operator session cookie | `__Host-luas_operator` / `luas_operator` | `__Host-fastbuild_operator` / `fastbuild_operator` |
| New API key prefix | `luas_` | `fastbuild_` |
| Project marker | `.luas-project.json` | `.fastbuild-project.json` |
| Images and Kubernetes objects | `luas-api`, `luas-web`, `luas-*` | `fastbuild-api`, `fastbuild-web`, `fastbuild-*` |
| Default database and Compose project | `luas`, `luas-dev` | `fastbuild`, `fastbuild-dev` |
| Packages | `luas-web`, `luas-admin`, `@luas/contracts` | `fastbuild-web`, `fastbuild-admin`, `@fastbuild/contracts` |

A fork updates its Go imports (`go mod edit -module` plus a replace of the import prefix), renames
`LUAS_*` variables in every environment, and rebuilds its images. Operators sign in again because
the cookie name changed. Existing API keys keep working: lookup uses the key hash, and only keys
issued from now on carry the `fastbuild_` prefix. A local `make dev` stack starts with a fresh
database because the Compose project name changed; `make dev-reset` under the old checkout removes
the old one.


### High — Audit history endpoints return keyset pages only

As scheduled in v0.23.0, `GET /v1/audit-logs` and `GET /v1/operator/audit-logs` no longer accept
`page`; a request with it returns `400 COMMON.INVALID_INPUT`. Every response is a keyset page with
`meta.per_page`, `meta.has_more`, and `meta.next_cursor`, and no `total`, `last_page`, or `links`.
Omit `cursor` (or send it empty) for the newest page and pass `meta.next_cursor` back for older
ones. In Go, use `ListForUserAfter` and `ListAuditLogsAfter` (and `FindByUserIDAfter` and
`FindAllAfter` on the repository); the offset methods are removed from the audit service,
`domain.AuditLogQuery`, and `domain.AuditLogRepository`.

## v0.23.0 — Go 1.26, database pool defaults, audit cursor pages, and batched audit writes

### High — Build with Go 1.26.9

`api/go.mod` requires Go 1.26.9 and the API image builds on `golang:1.26.9-alpine3.24`. Go 1.25 no
longer receives security fixes. Install Go 1.26.9 or let `GOTOOLCHAIN=auto` fetch it, and use
golangci-lint 2.14.0 or newer: releases built with Go 1.25 refuse to lint a Go 1.26 module.

### Medium — TypeScript 6 in the browser shells

Web and Admin build with TypeScript 6. Admin no longer sets the deprecated `baseUrl`; its `@/*`
path alias resolves relative to the tsconfig file. Forks that added `baseUrl`-relative imports
should switch them to the alias.

### Scheduled — Offset pages on audit history endpoints

`page` on `GET /v1/audit-logs` and `GET /v1/operator/audit-logs` is deprecated and will be removed in a
later minor release: each offset page counts every matching record. Send `cursor` instead (empty for
the newest page) and pass `meta.next_cursor` back for older pages. Cursor responses have
`meta.per_page`, `meta.has_more`, and `meta.next_cursor`, and no `total`, `last_page`, or `links`, so
a client that shows "page X of Y" or a total count must switch to next/previous navigation. Sending
both `cursor` and `page` returns `400 COMMON.INVALID_INPUT`.

### Medium — Request audit records are written after the response

`AUDIT_WRITE_MODE` defaults to `async`: request audit records are queued and written in batches, so
reading audit history immediately after a write can miss that write for about 50 ms, and a process
killed without a graceful shutdown loses the records still queued. Tests that assert on audit
history right after a request should set `cfg.Audit.WriteMode = config.AuditWriteModeSync`, as the
feature test harness does. Set `AUDIT_WRITE_MODE=sync` in deployments that need every record
committed before the response. Code that implements `domain.AuditLogRepository` adds `CreateBatch`,
`FindByUserIDAfter`, and `FindAllAfter`; code that implements `domain.AuditLogQuery` adds
`ListAuditLogsAfter`.

### Low — Audit keyset index migration

`2026_10_10_000000_add_audit_user_keyset_index` builds `(user_id, id)` with `CREATE INDEX
CONCURRENTLY` and then drops the single-column `user_id` index, so it does not block audit writes;
on a large table it takes time proportional to the table size.


### Low — Idle database connections follow the open limit

`DB_MAX_IDLE_CONNS` defaults to `DB_MAX_OPEN_CONNS` (previously 10). Each process keeps up to its
open limit of connections between bursts until `DB_CONN_MAX_IDLE_TIME` (15 minutes) retires them,
so PostgreSQL may show more idle connections than before. The total is still bounded by the
`DB_MAX_OPEN_CONNS` budget you already sized per replica. Set `DB_MAX_IDLE_CONNS` explicitly to keep
the old behavior, and remove `DB_MAX_IDLE_CONNS=10` from env files copied from the old example.

## v0.22.0 — Deprecation removals, authentication hardening, and structured production logs

### Low — `ROLE.NOT_FOUND` removed

The deprecated `ROLE.NOT_FOUND` value is gone from the API, `contracts/openapi.yaml`, and the Web
and Admin code lists, as scheduled in v0.21.0. Match `PERMISSION.ROLE_NOT_FOUND` instead.

### Medium — Operators sign in again after the session audience migration

`2026_10_04_000000_add_audience_to_authentication_sessions` marks every existing session as a
public-login session, and the operator routes now accept only sessions issued by
`POST /v1/operator/session`. Operators are signed out of the Admin Console once after the
migration. Public sessions are unaffected. Code that implements `domain.CredentialSignIn` or calls
`SessionService.Issue` passes a `domain.SessionAudience`.

### Medium — Production operator cookie names keep `__Host-`

Configuration validation rejects a production `OPERATOR_SESSION_COOKIE_NAME` without the `__Host-`
prefix. Unset it to use `__Host-fastbuild_operator`, or rename the custom value.

### Low — Login throttling counts failures per account

`AUTH_RATE_LIMIT_LOGIN_SUBJECT_MAX` now counts failed sign-ins per account instead of every
attempt per submitted identifier, and a correct password resets it. Review the value if it was
raised to absorb legitimate repeated sign-ins. `AuthAbuseGuard.AllowLoginSubject` is removed; the
user service enforces the budget.

### Low — JSON logging covers database and `log/slog` output

With `LOG_JSON=true`, database errors and slow queries arrive as `database.query_failed` and
`database.slow_query` events with `sql`, `rows`, and `elapsed_ms` fields instead of colored text,
and the ASCII banner is gone. Update log queries or alerts that matched the old text. Code that
calls `log/slog` now reaches the configured logger outputs. Console output in development is
unchanged.

## 2026-10-04 — Complete OpenAPI contract and error alignment

### Medium — Body validation is 422, invalid input is 400

The API now follows the global contract in `contracts/README.md`:

- A request body that fails field validation (`binding` tags through `handler.BindJSON`) returns
  `422 COMMON.VALIDATION_FAILED` with `errors` keyed by JSON field name. Before, it returned
  `400 COMMON.INVALID_INPUT` without field errors.
- `domain.ErrInvalidInput` maps to `400 COMMON.INVALID_INPUT`; it was `422` with the same code.
- A path ID of `0` returns `400` from `handler.ParseID`. Before, some permission routes returned an
  empty response for it.
- A body over a starter's own size cap returns `413 COMMON.REQUEST_TOO_LARGE`, as the global limit
  already did. Handlers that decode bodies themselves use `handler.WriteBodyError`.
- `GET /v1/operator/organizations/:id/members` returns `404 ORGANIZATION.NOT_FOUND` for an unknown
  organization instead of an empty page.

Clients that branch on `error_code`, as the contract requires, need no change. A client that
treated every `400` from a form submission as a field error should read `errors` from the `422`.

### Medium — Browser clients bind their schemas to the OpenAPI contract

`web/src/http/contract.ts` and `admin/src/http/contract.ts` derive request and response bodies
from the generated OpenAPI operations, and each feature service asserts that its Zod schemas accept
every body the contract allows. `corepack pnpm type-check` now fails when a client schema and the
contract drift; fix the side that is wrong rather than removing the assertion.

The Web setting, usage, and webhook features no longer reject a response because the server's
code-owned catalog has entries the client does not render. They read every entry with a generic
schema, validate the entries they render exactly, and ignore the rest, so deploying an API with a
larger catalog before the Web build no longer breaks those pages. A fork that relied on the client
rejecting unknown entries must check that on the server instead.

### Low — Every operation is in `contracts/openapi.yaml`

All 92 operations are described, and `make contract-check` fails when a route has no description or
a description has no route. Regenerate the browser types with `make contract-generate` after a
contract change. The health report's `latency_ms` is now milliseconds, and its duplicate
`duration` field is gone.

## 2026-10-03 — Security review fixes

### Medium — User writes are column-scoped

`user` repository `Update` now writes only `nickname`, `avatar`, `phone`, and `bio` and returns
`USER.NOT_FOUND` for a deleted account; sign-in records `last_login` through the new `RecordLogin`.
Before, both wrote the whole row they had read, so a sign-in or profile update racing a password
change, operator disable, or account deletion could restore the old password hash, re-enable the
account, or undelete it. A fork that relied on `Update` to persist other columns must add a
dedicated repository command for them.

### Medium — Usernames cannot contain `@`, and email sign-in resolves to the email owner

Registration rejects a username that contains `@` (`422`). A login identifier that contains `@`
matches the email first. Before, the documented username precedence was not applied at all (the
lookup returned the lowest ID), so an account registered with another account's email as its
username could capture that account's sign-in. Existing usernames are not changed.

### Low — Operator routes reject foreign origins on reads

Every `/v1/operator` request that carries an `Origin` outside `OPERATOR_ALLOWED_ORIGINS` now fails
with `403 OPERATOR.ORIGIN_REJECTED`, not only unsafe methods. Same-origin reads, which send no
`Origin`, are unaffected. The operator cookie is `Secure` whenever every allowed origin is `https`.

### Low — Webhook targets in IPv6 transition ranges are rejected

IPv4-compatible (`::/96`), NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), Teredo (`2001::/32`), and 6to4
(`2002::/16`) destinations fail with `WEBHOOK.INVALID_TARGET` unless private targets are explicitly
allowed.

## 2026-10-03 — Dependency security updates

### Medium — Toolchain and framework minimums raised

All open advisories are closed. A fork must pick up the same minimums:

- Go `1.25.13` (seven standard-library advisories in `1.25.12`); the API builder image is pinned to
  the matching digest in `api/Dockerfile`, `api/scripts/verify-container.sh`, and the container
  governance check.
- Next.js `16.3.8` and `eslint-config-next` `16.3.8` (three remote-code-execution advisories in
  `16.2.x`), axios `1.20.0`, vitest `4.1.11`.
- `google.golang.org/grpc` `1.83.2`, `golang.org/x/crypto` `0.55.0`, and OpenTelemetry `1.45.0`.
- The Web base image is Node `22.23.3` on Alpine 3.24 (OpenSSL fix), pinned by digest in
  `web/Dockerfile`, `web/scripts/verify-container.sh`, and the container governance check.
- pnpm overrides in all three `pnpm-workspace.yaml` files now force patched `sharp`, `undici`,
  `js-yaml`, `browserslist`, `baseline-browser-mapping`, `brace-expansion`, and `@humanfs/node`.

axios `1.20` changed its method return types; `web/src/http/request.ts` narrows the unwrapped
payload in one helper. A fork that calls `axios` instances with two explicit type arguments
(`get<T, T>`) should do the same.

## 2026-10-02 — Admin Console starter administration

### Low — Operator routes and screens for organizations, webhooks, and notifications

When `operator` is selected together with `organization`, `webhook`, or `notification`, the API now
serves read-mostly operator routes for that starter under `/v1/operator`
([`contracts/OPERATORS.md`](contracts/OPERATORS.md)): an organization directory with members,
secret-free webhook endpoints, deliveries, and attempts with delivery replay, and the notification
delivery ledger without content. A deployment that selects those starters but must not expose them
to operators has to remove the mounts in `api/internal/modules/operator/routes.go`.

The Admin Console shows the matching screens only when `VITE_OPTIONAL_FEATURES` lists
`organization`, `webhook`, or `notification` in addition to `operator`. No migration.

### Low — `operator.NewHandler` takes a `Surfaces` struct

`operator.NewHandler(service, guard, cfg, settings)` became
`operator.NewHandler(service, guard, cfg, operator.Surfaces{...})`. Wire injects `Surfaces`; only a
fork that constructs the handler by hand must change the call.

## 2026-10-02 — Schema cleanup

### Low — `notification_preferences.user_id` loses its sequence default

Migration `2026_10_02_000000_drop_notification_preferences_user_id_sequence` drops the
`notification_preferences_user_id_seq` default left by the original `bigserial` definition. The
column is always the owning user's ID, so no application write used the sequence. Run migrations
with the `notification` starter selected; a fork that inserted preference rows without `user_id`
must now supply it.

## 2026-10-01 — Operations hardening

### Medium — CLI plugins no longer load from the current directory

`plugin:list` and plugin dispatch search only absolute `PATH` entries, and plugin names must match
`[a-z][a-z0-9-]*`. A plugin that lived only in the working directory must move onto `PATH`.

### Low — Durable task operations

New commands `workflow:tasks`, `workflow:retry`, `workflow:cancel`, and `workflow:prune` require
`QUEUE_DRIVER=postgres`. Finished tasks were never deleted before; schedule `workflow:prune`
(default retention 720h) to bound the `workflow_tasks` table.

## 2026-10-01 — Module ownership and generator

### Medium — Starters own their error mappings

`internal/bootstrap/domain_error_mappings.go` now maps only shared errors (not found, conflict,
invalid input, unavailable, authentication required, permission denied, legacy role). Each starter
maps its own errors in `error_mappings.go` through the new `assembly.ErrorModule` capability. A fork
that added mappings to the central file should move them into its starter's
`RegisterErrorMappings`; `registerDomainErrorMappings` now also takes the starter registry.

### Low — `make:module` generates a wired optional starter

The generator adds a starter manifest, error-mapping hook, `auth`-protected routes, and a frozen SQL
migration, and registers the starter constant and catalog entry. Generated packages drop underscores
(`blog_post` directory, `blogpost` package).

### Low — Test doubles and removed middleware

- `internal/infra/testing.FakeMailer` records email for any starter mail seam.
- The unused `internal/infra/middleware` CORS implementation was removed; the kernel uses
  `gin-contrib/cors`.

## 2026-10-01 — Platform operator starter

### Low — New optional `operator` starter

Opt-in only; nothing changes unless `operator` is added to `OPTIONAL_STARTERS`.

- Selecting it requires `OPERATOR_ALLOWED_ORIGINS` (exact Admin Console origins) and adds the
  `platform_operators` migration, `/v1/operator/*` routes, and `operator:grant`, `operator:revoke`,
  and `operator:list` commands. Grant the first operator with `fastbuild operator:grant <email>`.
- To require operator sign-in in the Admin Console, build it with `VITE_OPTIONAL_FEATURES=operator`
  and route the Admin origin's `/api/*` to the Go API on the same origin. Without the flag the
  console is unchanged.
- New error codes: `OPERATOR.FORBIDDEN`, `OPERATOR.ORIGIN_REJECTED`, `OPERATOR.CSRF_REJECTED`,
  `OPERATOR.TARGET_PROTECTED`. Clients that switch exhaustively on `error_code` should add them.
- `domain.CredentialSignIn` and `domain.SessionRevoker` are new user-starter seams; the public login
  now shares its credential check with operator sign-in without behavior change.
- `domain.UserAdministrator` is a new user-starter seam used by `/v1/operator/users`. Disabling an
  account through it revokes the account's sessions in the same transaction (reason
  `account_disabled`); ending sessions uses the new revocation reason `operator`.
- `domain.AuditLogRepository` gains `FindAll`, and `domain.AuditLogFilter` gains `UserID`, `From`, and
  `To`. Custom audit repositories must implement `FindAll` (newest first, `From` inclusive, `To`
  exclusive).
- The setting starter's `Handler` exposes `AppList`, `AppSet`, and `AppReset` for app-scoped settings.
  They perform no authorization; mount them only behind an authorizing starter such as `operator`.

## 2026-09-30 — Dead code and dialect cleanup

### High — Unused API packages removed

Removed with no production callers: `internal/infra/{queue,schedule,retry,http,lang,types,contracts}`,
`internal/infra/events/dispatcher.go` (global `SimpleDispatcher`), `pkg/{hash,utils,request,
resource,encryption,validation,support,events}`, and the `api/tests/unit` directory.

- Queue and scheduler code: import `internal/capabilities/workflow` directly. `queue.New()` is
  `workflow.NewQueueManager()`, `schedule.New()` is `workflow.NewScheduler()`, and
  `schedule.Global()` is `workflow.GlobalScheduler()`; other names are unchanged.
- `pkg/encryption`: use `internal/capabilities/crypto`.
- `pkg/events.Event`: use `events.BasicEvent` from `internal/infra/events`. The embedded field of
  `events.WrappedEvent` is now `BasicEvent`.
- Tests formerly in `tests/unit` now live beside their packages as `*_external_test.go`; CI targets
  (`test-race-critical`, `benchmark-workflow`) point at `./internal/capabilities/workflow`.
- `make governance` now rejects `support`, `utils`, `common`, and `helpers` packages under `pkg/`
  and `internal/infra/`.

### Medium — Schema builder is PostgreSQL-only

The MySQL grammar and the MySQL-only `ColumnDefinition.After` and `First` methods were removed.
`schema.NewGrammar` always returns the PostgreSQL grammar.

### Low — Deprecated registries and unused Web utilities removed

- `migrations.Default()`, `seeders.Default()`, and `seeders.RunDefault()` are gone; use
  `starter.DefaultMigrations()`, `starter.DefaultSeeders()`, or the configured variants.
- Web `src/utils` keeps only `cn`. The unused `string`, `date`, `object`, `array`, `validation`, and
  `event-bus` utilities and the `useEventBus` hook were removed.

### Scheduled — `ROLE.NOT_FOUND` error code

`ROLE.NOT_FOUND` is a deprecated legacy value in the public error-code enum and is no longer emitted
by any starter; access roles use `PERMISSION.ROLE_NOT_FOUND`. It will be removed from
`contracts/openapi.yaml` in a later release. Stop matching on it now.

## 2026-09-30 — API assembly hardening

### High — Released migrations frozen as SQL

Versioned migrations no longer call `AutoMigrate` on module persistence structs. Existing databases
need no action: migration names are unchanged and the schema is byte-identical.

- Write new migrations as SQL through `execStatements` or with the schema builder; never import
  `internal/modules` or `internal/capabilities` from `database/migrations`.
- `TestMigrationsProduceGoldenSchema` compares a fresh database with
  `database/migrations/testdata/schema.golden.sql`. When you add a migration, regenerate it with
  `FASTBUILD_UPDATE_GOLDEN_SCHEMA=1` and review the diff.

### High — Starter handlers injected as one struct

`starter.NewConfiguredRegistry`, `ConfiguredManifests`, `DefaultManifests`, and `OptionalManifests`
take a `*starter.Handlers` instead of positional handler parameters. Metadata-only callers pass
`nil`. A fork that added a starter adds one `Handlers` field and one manifest line, then runs
`make wire`.

### Medium — Starter names come from constants

Use `config.Starter*` constants and `cfg.Starters.Selected(name)` instead of string literals.
Add a constant and a `StarterNames()` entry for each new starter; a catalog test enforces the match.

### Medium — Removed domain event system and service locator

`internal/domain/{aggregate,events}.go` and `internal/infra/{container,lifecycle,pipeline,breaker}`
were removed. Publish events through the injected `events.EventBus`.

### Low — Wire drift check

CI runs `make wire-check`. Resolve `wire_gen.go` merge conflicts by running `make wire`, never by
hand. See `api/docs/adr/0014-wire-maintenance-posture.md`.
