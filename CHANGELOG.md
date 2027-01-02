# Changelog

Notable changes to FastBuild. Downstream migration steps for each change are in
[`UPGRADING.md`](UPGRADING.md); the long-running quality record is in
[`docs/FRAMEWORK_QUALITY_ROADMAP.md`](docs/FRAMEWORK_QUALITY_ROADMAP.md).

## Unreleased

### Added

- **AI reading and writing help.** `POST /v1/mailboxes/:mailbox_id/messages/:message_id/summaries`
  summarizes a thread up to a message with what it asks of the reader and, for members who may send,
  up to three quick replies; `.../translations` translates one message; and
  `POST /v1/mailboxes/:mailbox_id/text-rewrites` makes text being written shorter, more formal,
  friendlier, corrected, translated, or rewritten by an instruction. They need the organization's AI
  triage switch (rewrites also its drafts switch), share its daily AI cap, see masked mail only, and
  store nothing. AI triage reasons are now written in the language of the email.
  In the Web inbox, an open message shows an AI summary card (asks with due dates, feedback, and
  quick replies that open the reply window), offers a translation when the mail is in another
  language than the reader's, and the inline reply box gains an AI rewrite menu with undo.
  With nothing open, the reading pane shows "Today": counts and lists of mail that needs a reply
  (longest waiting first, with the AI's reason), mail with a deadline (nearest first), and a line
  on mail that is only for information with "mark all read", plus a box that opens Ask.
  Mail in another language is now translated as soon as it opens, and a quick reply picked from
  the summary goes into the reply box in the sender's language.
- **DNS host instructions in the company mail setup.** The records step names where the domain's DNS
  is managed (Alibaba Cloud, Tencent Cloud DNSPod, Huawei Cloud, West.cn, Cloudflare, GoDaddy, or
  Namecheap), lets the reader pick another, and writes each record the way that console wants it:
  Huawei Cloud leaves the host of the domain itself empty and puts the MX priority in the value. It
  adds that host's reminders, such as the default resolution line or turning off Cloudflare's proxy,
  a link to its help page, and the same in the text passed on to a colleague.
- **DNS facts in domain previews.** `POST /v1/mail-domain-previews` answers `detected_dns_provider`,
  `existing_spf`, and `has_cname_conflict` in every domain mode, and domain records carry
  `relative_name`. Huawei Cloud's current name servers, DNSPod's `dnsv*.com`, and West.cn are now
  recognized. Clients with strict response checks must accept the new optional fields.
- **Demo inbox for local development:** with `MOCK_DEMO_INBOX=true`, the development mock gives an organization's first mailbox six labelled demo messages, some already read, one starred and one with a CSV attachment, so the inbox can be checked against the design without a real API.
- **Personal space.** Every account has one space of its own, separate from its teams:
  organizations carry `kind` (`personal` or `team`) and `PUT /v1/organizations/personal` opens the
  caller's, creating it on first use. Nobody can be invited to it, it cannot be transferred, it does
  not count against the team limit, and it closes with the account (`ORGANIZATION.PERSONAL_SPACE`).
  The migration marks existing unshared "Personal" organizations.
- **Archive view.** `GET /v1/inbox-messages` takes `view=archive`: archived inbound mail of every mailbox
  the caller reads.
- **Pricing page.** `/pricing` says what Zmail costs today, and the home page compares the hosted
  service with running it yourself.
- **Public templates page.** `/templates` shows the built-in templates to everyone, with a page for each
  one and a link into the console's library that survives signing in.
- **Saved replies.** The quick reply in the inbox offers built-in replies and the team's templates, and
  asks before sending one with details still to fill in.
- **Template library.** The templates page offers ready-made emails in English and Chinese, replacing
  the three starters. Seven are for mail an app sends, such as codes and receipts, and open on the
  developer page with their variables declared. A team sets its name, logo, button color, and address once
  per browser, previews a template on a desktop, on a phone, and in the dark, and starts an unsaved
  copy in the editor. A saved template opens straight in a new broadcast or copies as an API example,
  and a test send goes to the signed-in person by default.
- **Company mail setup.** `/console/admin/setup` takes a team from its domain to the first answered
  email: it finds where the setup stands from server data, so any owner or admin can carry on, checks
  DNS while the page is open, reads a pasted list of people, and tests with a real email. The DNS
  instructions can be passed on as plain text. The team overview and the Domains page lead to it.
  A domain whose mail arrives elsewhere starts as send-only; a separate step moves incoming mail
  once it has a mailbox, the old MX records are saved, and the domain name is typed to confirm.

### Changed

- **Console navigation.** One sidebar with a space switcher replaces the header, the Simple/Full
  toggle, the organization menu, and the admin area's second sidebar. Personal holds the caller's
  mail and accounts; a team holds its overview, inbox, delivery log, outreach, and, for owners and
  admins, its management pages; account settings have a menu of their own. Old addresses redirect.
- **Inbox.** The inbox no longer brings its own sidebar: its title opens the views, and a button
  beside it picks the mailboxes.

### Fixed

- **Interrupted sends.** A direct or broadcast message whose API or worker process stopped during the
  provider call no longer stays `queued` forever. After 15 minutes it becomes `failed` with
  `transport.unknown_outcome` and is never sent again, so a broadcast with such a recipient finishes.
- **Scheduled mail after a departure.** When the owner of a personal mailbox leaves the organization,
  mail still waiting or scheduled in it is canceled at once instead of being sent until a handover.
- **Daily cap of shared-domain mailboxes.** The cap counts only the mailbox's own sends, not what the
  rest of the organization sends.
- **Early SES events.** A bounce, complaint, or delivery that SES reports before the send has recorded
  its message id is answered `503`, so Amazon SNS retries it instead of losing it.
- **Broadcasts for members.** A member with the broadcasts grant can now send, schedule, pause,
  resume, and cancel in the Web, as the API already allowed, from any mailbox they may send from.
  Without the templates grant the editor offers a saved template instead of writing in place, which
  failed on saving.
- **Own-DNS domains in the Web.** Connecting a domain whose DNS stays at the organization's own host
  no longer shows an error after it succeeded: the Web now reads the ownership (`verification`)
  record and `relative_name` the API lists, and the contract documents both. A pending one now
  refreshes by itself, and its propagation and changed-record states are explained.

## v0.28.1 — 2026-12-16

### Security

- **vite advisory GHSA-p4f5-76q4-ffq7.** Web's test toolchain moves from vite 7.3.7 to 7.3.8 and
  the Admin Console's build moves from vite 8.3.4 to 8.3.7, both pinned through the
  `pnpm-workspace.yaml` overrides, so the release dependency scan passes. No runtime or API change.
  The v0.28.0 tag was never published: its release run stopped on this advisory.

## v0.28.0 — 2026-12-16

### Added

- **Amazon SES account status.** The SES card on the Admin Console's Mail providers page shows
  whether the instance's SES account is still in the sandbox (with a hint to request production
  access), whether SES paused sending, the enforcement status, and the 24-hour quota usage and
  send rate, read live from SESv2 `GetAccount`. `GET /v1/operator/mail-providers/ses-account`
  (`operator:manage`, 10 second limit, provider refusals reported as `outcome`). No migration.
- **Own domains on an instance without Cloudflare.** With `MAILBOX_SES_OWN_DNS_ENABLED`, connecting a
  domain from the Web now uses own-DNS mode: the organization adds the listed records at its own DNS
  host and Amazon SES verifies them. The domain page drops the Cloudflare name-server steps and the
  "connect your own Cloudflare account" option there, and the Cloudflare connection routes answer
  `404 MAILBOX.DOMAINS_DISABLED`. `GET /v1/mailbox-domains` items gain `custom_domain_mode` and mail
  domains gain `dns_mode`.
- **Organization-owned Amazon SES connection.** An organization owner or admin can connect the
  organization's own Amazon SES account (long-term access key, region, optional configuration set)
  on the Domains page. Zmail verifies the keys with SESv2 before storing them encrypted, shows
  only the masked key and the account's sending, sandbox, and quota status, and lets them bind
  domains whose SES identity is verified for sending. A bound domain sends only through that
  account, ignoring the outbound provider policy, with no fallback. New routes are under
  `/v1/mail-ses-connection` (contract: `contracts/mail/DOMAINS.md`), and mail domains gain
  `ses_connection_bound`. Migration `2027_01_08_090000_add_mail_ses_connections` adds the
  `mail_ses_connections` table and `mail_domains.ses_connection_id`.
- **Mail provider status and test sends.** The Admin Console's Mail providers page shows which
  outbound providers the instance configured (Cloudflare, Amazon SES), the default transport, and
  the non-secret SES settings, and sends one test message through a chosen provider, showing the
  provider message ID or its rejection code with a setup hint. The organization outbound-provider
  control warns when the chosen policy cannot send. `GET /v1/operator/mail-providers` and
  `POST /v1/operator/mail-providers/test-sends` (`operator:manage`, 5 test sends per operator per
  minute, audited without addresses). No migration.
- **SES delivery event setup and recent events.** The Amazon SES card on the Mail providers page
  lists the steps to wire SES events through Amazon SNS (topic, HTTPS subscription to the callback
  URL derived from `APP_URL` with copy buttons, configuration-set event destination,
  `MAILBOX_SES_CONFIGURATION_SET` and `MAILBOX_SES_SNS_TOPIC_ARN`) while they are not wired, and the
  last 20 stored SES delivery events (time, type, detail tokens, SES message ID, no recipients) once
  they are. `GET /v1/operator/mail-providers` adds `sns_callback_path` and `sns_callback_url`; new
  `GET /v1/operator/mail-providers/ses-events` (`operator:manage`). No migration.
- **SES sender identity check.** Before a test send, the Mail providers page checks whether Amazon
  SES can send from the From address (default `noreply@<sending domain>`): the email or domain
  identity (parent domains included) in the configured region, its verification, DKIM signing, and
  MAIL FROM status, each with the fix and the DNS records to publish.
  `POST /v1/operator/mail-providers/ses-identity-checks` (`operator:manage`, 5 checks per operator
  per minute, read-only SESv2 `GetEmailIdentity`, audited without addresses). No migration.
- **Sign in with Google.** "Continue with Google" on the sign-in and sign-up pages (OAuth 2.0
  authorization code with state, nonce, and PKCE; ID token checked against Google's keys). A new
  Google user gets an account with the verified Google email, an existing account with that email is
  linked instead of duplicated, and later sign-ins match the Google subject. The return URL survives
  the round trip. `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` turn it on; the redirect
  URI is `<NEXT_PUBLIC_APP_URL>/api/auth/google/callback`. Migration
  `2026_12_29_090000_add_user_identities`.
- **Registration email codes.** Self-registration proves the address: `POST /v1/register/email-codes`
  mails a 6-digit code (10 minutes, 5 attempts, one per minute and 5 per hour per address, nothing
  mailed to an address that has an account), and `POST /v1/register` takes `email_code`. The Web
  sign-up page sends the code first, with a 60-second resend countdown.
  `AUTH_REGISTRATION_EMAIL_CODE_REQUIRED` defaults to `true`. Migration
  `2026_11_27_090000_create_registration_email_codes`.
- **Mailbox organize.** Every message has a placement: `default` (Inbox or Sent), `archive`,
  a mailbox `folder`, or `trash`, where it is deleted for good after 30 days by
  `mail:broadcast:work`. Mailboxes gain up to 100 shared folders and 100 shared colored labels
  (`/v1/mailboxes/{mailbox_id}/mail-folders` and `/mail-labels`), per-person stars, conversation
  threads (`group=thread` on the message list and `GET /v1/mailboxes/{mailbox_id}/threads/{thread_id}`),
  updates of up to 100 messages at once (`POST .../message-updates`), emptying the trash
  (`POST .../trash-purges`), and unread and starred counts per placement and folder
  (`GET .../message-counts`). Messages gain `placement`, `folder_id`, `label_ids`, `starred`,
  `thread_id`, and `trashed_at`; mailboxes gain `access.organize`. Outbound mail carries its own
  `Message-ID` and the `References` of the message it answers. Migrations
  `2026_11_21_090000_add_mail_organize` (requires `pg_trgm`) and
  `2026_11_21_090100_backfill_mail_threads`.
- **Message search and unread filter in a mailbox.** `GET /v1/mailboxes/{mailbox_id}/messages`
  takes `q` and `unread`. `q` matches the subject, the sender address and name, the `to` and `cc`
  addresses, and the text body, outside the trash; a search the database cannot finish within 2
  seconds is `422 MAILBOX.SEARCH_TOO_BROAD`. Unread is the caller's own read state: another member
  opening a message does not change it.
- **Reply all, forward, and a reading pane.** An open message offers reply all and forward next to
  reply, with the original quoted; all three need `send` on the mailbox. On wide screens the list
  stays beside the open message, with previous and next buttons.
- **Remembered organization and console polish.** The mail pages reopen the organization last
  chosen in the session when the link names none, and the broadcast, contact, template, home, and
  console pages were reworked (broadcast preview, schedule time zone, unsaved-change prompts, a
  sample contact CSV).
- **Broadcast variables.** A broadcast can fill template values shared by every recipient, such
  as a promotion code or an event date, in the new `variables` field
  (`mail_broadcasts.variables`, migration `2026_11_18_100000_add_mail_broadcast_variables`). A
  contact's own property of the same name wins; `email`, `first_name`, `last_name`, and
  `unsubscribe_url` still come from each contact. The broadcast form lists the template's
  variables and warns about one with no value and no fallback.
- **Visual template editor.** Templates are built from blocks (heading, text, button, image,
  divider, spacer, footer) with email colors, a formatting toolbar, and a field picker, and preview
  live. The console renders email-safe HTML and plain text from the design; the API stores the
  design in the new `design` field (`mail_templates.design`, migration
  `2026_11_18_090000_add_mail_template_design`) and keeps sending the bodies. HTML templates stay
  in the HTML editor; switching between the two asks first.
- **A Zmail console home and login page.** The console opens on the mail areas (emails,
  broadcasts, contacts, templates, mailboxes, domain) and a getting-started checklist. The login
  page describes Zmail, drops the inactive GitHub button, and replaces sign-up with an invitation
  hint when the web runs with `AUTH_REGISTRATION_ENABLED=false`; `/register` then redirects to
  `/login`.

### Changed

- **25 MiB attachments.** A message carries up to 25 MiB of attachments (was 4 MiB), inbound raw
  mail and mail app submissions up to 40 MiB (were 5 MiB and 8 MiB). The composer shows upload
  progress for large sends. A message no configured provider can carry (Cloudflare Email Sending
  25 MiB, Amazon SES 40 MB encoded) is kept as `failed` and answers the new
  `413 MAILBOX.MESSAGE_TOO_LARGE`. Large bodies are admitted against
  `MAILBOX_LARGE_BODY_BUDGET_MB` for sends and `MAILBOX_INBOUND_BODY_BUDGET_MB` for inbound
  deliveries (default 64 each). Migration
  `2027_01_13_090000_raise_mail_size_limits`; see `UPGRADING.md` for memory and proxy settings.
- **The Web console in an AffectUI-inspired visual language.** Monochrome ink-on-white panels on a
  grey tray, Inter with tight tracking, a dark gradient primary button (a light one in dark mode), a
  0.97 press scale, and a 2px blue focus outline. Depth has three levels: content inside the white
  panel is flat (spacing, a light well, or a 1px divider), panels and fields carry one 7% hairline,
  and only menus, popovers, dialogs, and tooltips cast a shadow. The console home gains a ⌘K page
  palette, `G`-then-letter shortcuts, and a stepped setup guide; the inbox reader shows status,
  assignee, and mailbox on one line, and the inline reply is one box with Send, Draft with AI, and
  the ⌘↵ hint. Web only: no API or contract change and no migration.
- **Deleting a message moves it to the trash.** `DELETE /v1/mailboxes/{mailbox_id}/messages/{message_id}`
  trashes a message (needs `send`); only a message already in the trash is deleted for good (needs
  `organize`), as is everything in the trash on `POST .../trash-purges`.
- **`unread_count` counts only the Inbox.** A mailbox's `unread_count` counts inbound mail in the
  `default` placement that the caller has not read; archived, foldered, and trashed mail no longer
  counts.
- **A failed background refresh keeps the mailbox on screen.** When a poll of the list or of an open
  message fails, the console keeps what it showed with a short notice instead of replacing it with
  an error.

### Fixed

- **Connecting a domain no longer times out in the console.** Cloudflare setup runs in the
  background: `POST /v1/mail-domains` and `/setups` return at once with `setting_up: true`, and the
  console reads the domain again every 3 seconds until the records appear. Before, the console's
  5-second upstream timeout cancelled the setup halfway.

### Security

- Go 1.26.12 replaces Go 1.26.11 (`api/go.mod` and the digest-pinned API builder image), closing
  five standard-library advisories (GO-2026-7037, -7039, -7049, -7051, -7052); `golang.org/x/net`
  0.64.0 closes GO-2026-7052 there too, and `golang.org/x/crypto` moves to 0.60.0 with it.
- `semver` 6.3.2 and 7.8.6 (GHSA-rfgr-cjwv-66j6), pinned by pnpm overrides in the Web, Admin
  Console and desktop lockfiles.

### Added (earlier)

- **System mail through Cloudflare, and password reset in the console.** `MAIL_PROVIDER=cloudflare`
  sends password resets, invitations, and notifications through Cloudflare Email Sending, reusing
  the mailbox credentials. The console gains a forgot-password page (`/forgot-password`) backed by
  `POST /api/auth/password-reset` and `/api/auth/password-reset/confirm`.
- **Self-hosted backups.** `deploy/self-host/backup.sh` writes a checked database dump and the
  secrets archive daily, keeping 14 days.

- **Organization domains.** With `MAILBOX_CUSTOM_DOMAINS_ENABLED=true`, owners and admins connect
  their own domains through `/v1/mail-domains`. Zmail enables Email Routing and Email Sending in
  Cloudflare, adds the missing sending and DMARC records without touching existing ones, and
  reports each required record as in place, missing, or in conflict. Mailboxes can be created on a
  verified domain with the new `domain` field; each gets its own routing rule to the Email Worker.
  `GET /v1/mailbox-domains` now lists the shared domain and the verified organization domains.
- **Broadcast safety.** Only owners and admins send, cancel, pause, and resume broadcasts. A
  broadcast can go to a random test group first (`test_percent`, `test_wait_minutes`) and send to
  everyone else only if the test group's bounce and complaint rates are acceptable. Every broadcast
  pauses on its own at 5% bounces or 0.3% spam complaints, in the new `paused` status, and
  `POST /v1/mail-broadcasts/{id}/pauses` and `/resumptions` control it by hand. Counts gain
  `bounced` and `complained`. The console picks the sending domain before the mailbox.

## v0.27.0 — 2026-11-17

### Added

- **Self-hosting bundle.** `deploy/self-host/` runs Zmail on one server with Docker Compose:
  PostgreSQL with TLS and separate owner and runtime roles, a migration job, the API, the webhook
  and broadcast workers, and the Web console behind the host's reverse proxy. `init-env.sh`
  generates the secrets, `create-user.sh` creates accounts while sign-up is closed, and `smoke.sh`
  checks a running instance.
- **Closed registration.** `AUTH_REGISTRATION_ENABLED=false` makes `POST /v1/register` answer `403`;
  login and existing accounts are unaffected. A production instance seeds no default account.
- **Broadcasts.** `/v1/mail-broadcasts` sends one template to a contact list, now or at a scheduled
  time, through the `mail:broadcast:work` worker. Each recipient is sent once with its own
  idempotency key, the run pauses at the daily send limit and resumes later, and progress is
  reported per recipient. Every message carries an unsubscribe link and `List-Unsubscribe`
  headers; `POST /v1/mail-unsubscribes/{token}` and the public `/unsubscribe/[token]` page record
  the choice. Bounces and complaints suppress the contact. Requires `MAILBOX_PUBLIC_URL`.
- **Contacts and lists.** `/v1/mail-contacts` and `/v1/mail-contact-lists` keep one contact per
  address per organization with a subscription status and custom properties.
  `POST /v1/mail-contact-imports` imports CSV (up to 10,000 rows) and reports skipped lines.
- **Templates.** `/v1/mail-templates` stores subject, HTML, and text with `{{name}}` and
  `{{name|fallback}}` variables. Previews and test sends use sample values, and the send routes
  accept a `template` with variables; a missing variable answers `422`
  `MAILBOX.TEMPLATE_VARIABLES_MISSING`.
- **Attachments.** Sent and received messages keep up to 10 attachments (4 MiB in total), and
  `GET /v1/mailboxes/{id}/messages/{id}/attachments/{id}` downloads one.
- **Mail webhooks.** With the `webhook` starter, organizations subscribe to
  `mail.message.sent`, `failed`, `received`, `delivered`, `delivery_delayed`, `bounced`,
  `complained`, and `suppressed` events, published through a transactional outbox.

### Added

- **Delivery events.** A sent message now records what happened to it per recipient: `accepted`,
  `delivered`, `deferred`, `bounced`, `failed`, `rejected`, and `complained`. The send call stores
  the provider's immediate result; later events come from a Cloudflare Queues event subscription
  through the Email Worker and `POST /v1/mail-delivery-events`. Message detail returns the history
  as `events`, and listings carry a `last_event` summary. Opens and clicks are not tracked.
- **Organization mailboxes.** Mailboxes and their mail now belong to an organization instead of a
  user. Every mailbox route takes the `Organization-Id` header; members read and send, and only
  owners and admins create or delete mailboxes. Limits are per organization (50 mailboxes, and the
  daily send limit). API-key routes take the same header and act with the key owner's current
  membership. Existing mailboxes move to the organization their creator joined first; a mailbox
  whose creator belongs to none keeps its mail and is left unowned. `mailbox` now requires the
  `organization` starter and Web feature.
- **Email log and statistics.** `GET /v1/mail-messages` lists messages across all of a user's
  mailboxes with direction, status, mailbox, and text filters. `GET /v1/mail-message-stats`
  returns sent, failed, and received counts per UTC day. `GET /v1/mailbox-domains` now reports the
  outbound provider, whether inbound mail is enabled, and the daily send limit. The Web console
  gains an Emails page built on them.
- **Unread counts.** `GET /v1/mailboxes` returns `unread_count` for each mailbox, and the Web
  console shows it as a badge that follows read state.
- **Programmatic sending.** Backend services send mail with an API key through
  `POST /v1/outbound-mail-messages` (scope `mail:send`) and check a message with
  `GET /v1/outbound-mail-messages/:message_id` (scope `mail:read`). Both send routes accept an
  `Idempotency-Key`: a repeat with the same content returns the first attempt's outcome without
  calling the provider again, and a repeat with different content is `409`.
- **Mailbox starter.** The optional `mailbox` starter gives each user up to 10 addresses on one
  configured domain, with inbox and sent folders, read state, and deletion. Sending goes through the
  Cloudflare Email Sending REST API and reports the provider's real outcome: a rejected message
  answers `502 MAILBOX.DELIVERY_FAILED` and stays in the sent folder as `failed`. Inbound mail
  arrives from a Cloudflare Email Worker (`deploy/cloudflare/email-worker`) as an HMAC-signed
  delivery that is stored once per mailbox. A log transport makes local development work without a
  Cloudflare account, and production startup rejects it. Released addresses stay reserved, and
  account deletion removes the user's mailboxes inside the account transaction. See
  `contracts/MAILBOXES.md` and `docs/plans/mailbox.md`.

## v0.26.0 — 2026-10-25

### Added

- **Route boundaries.** The Admin Console router renders a translated error page with the API
  `request_id`, a retry, and a link home instead of a blank screen, plus a pending skeleton;
  signed-out errors return to sign-in. The Web console has its own `error.tsx`, `loading.tsx`, and
  `not-found.tsx` inside the console shell.
- **Database metrics and worker tracing.** With `METRICS_ENABLED=true`, a GORM plugin records
  `db_queries_total` and `db_query_duration_seconds` by operation and bounded table label (never SQL
  text or values), and a scrape-time collector reports `sql.DBStats` pool gauges. `workflow:work`,
  `workflow:schedule:work`, `notification:work`, and `webhook:work` start tracing like the HTTP
  server and continue queued `traceparent`s. Outbound AI, webhook, and R2 calls get client spans
  through `pkg/tracedhttp`, which records no URL, host, path, query, or headers and propagates no
  trace context to third parties. See `api/docs/OBSERVABILITY.md`.
- **Admin Console interactions.** A command palette (⌘K / Ctrl+K) shares one navigation list with
  the sidebar; audit rows expand to resource, target, result, and request with a copyable request
  ID, and applied filters show as removable chips; notification deliveries show status tiles and an
  opt-in 30-second refresh; the overview shows failed deliveries; unsaved app-setting edits are
  highlighted; sign-in has a password reveal and a Caps Lock warning.
- Shared Admin `DataTable` (with optional expandable detail rows) and `Pagination` components
  replace the hand-built tables and pager on every list page.
- The Admin Console has a deployment path: `admin/Dockerfile` builds a digest-pinned, non-root,
  read-only nginx image with SPA deep-link fallback, immutable hashed-asset caching, browser
  security headers, and a same-origin `/api` proxy to the API. `deploy/kubernetes/base/admin.yaml`
  deploys it, the example overlay selects the `operator` starter with `OPERATOR_ALLOWED_ORIGINS`,
  and `admin-container.yml` and the release workflow verify and scan the image.
  `admin/docs/DEPLOYMENT.md` documents both container and object-storage/CDN hosting.

### Changed

- Web devtools routes (`/styleguide`, `/i18n-test`) return 404 in production builds unless
  `NEXT_PUBLIC_DEVTOOLS_ENABLED=true`; the proxy rewrites them before any sign-in redirect, and the
  console hides their links. The unused `dashboard-stats`, `dashboard-chart`, and
  `activity-timeline` console components are removed.
- `/v1/health` is registered by the health package instead of a duplicate handler in
  `routes/api.go`; its response and OpenAPI operation are unchanged.
- CI runs less often: scheduled workflows run weekly on Monday instead of nightly, and draft pull
  requests run no checks until they are marked ready for review (see `docs/CI.md`).

### Fixed

- An OpenAI stream that hits `http.Client.Timeout` mid-body is classified as
  `context.DeadlineExceeded`.
- The Admin Console's recommended CSP blocked the toast library's runtime stylesheet; `style-src`
  now allows inline styles while scripts stay `'self'` only.

## v0.25.1 — 2026-10-12

### Fixed

- Projects created with `make init-project` pass their own checks again: the README no longer links
  the removed `registry/`, the registry fragment check and the registry tests skip without it, and
  the plugin fixture keeps the scaffold's module path.
- `api/.gitignore` ignored every path named `fastbuild` or `server`, including the `cmd/fastbuild`
  and `cmd/server` sources; the rules now match only the built binaries.

### Added

- `scripts/verify-init-project.sh` and the **Initialized project** CI job initialize a copy of the
  scaffold and run its governance, contract, and API checks.

## v0.25.0 — 2026-10-12

### Added

- **Plugin registry.** Reviewed capabilities distributed as source: `plugin:search` and
  `plugin:info` (with `--format=json` for agents), `plugin:add` (checksum-verified, atomic with
  rollback, `--dry-run`, imports rewritten to the project's module), `plugin:status`, and
  `plugin:index` for maintainers. Installs are recorded in `fastbuild.plugins.lock`. Projects created
  with `make init-project` install from the FastBuild release they started from.
- **`knowledge-base` plugin**, the first official plugin: organization knowledge articles with
  full-text search and substring search that works for Chinese.
- **`plugin-integration` skill** that teaches coding agents to find, install, integrate, and verify
  plugins.
- Every official plugin is installed into a copy of the API, built, and tested in tier 1, and its
  contract fragment is merged and linted by `make contract-check`.
- [`docs/VISION.md`](docs/VISION.md), [`docs/ROADMAP.md`](docs/ROADMAP.md), and the
  [plugin registry plan](docs/plans/plugin-registry.md).
- **Slots and the plugin lifecycle.** Core files mark named extension points
  (`fastbuild:slot <name>`, listed by `plugin:slots`); plugins and `make:module` edit core files only
  there. The lock file records every file checksum, slot line, and contract addition, so
  `plugin:update` replaces untouched files and merges edited ones three ways, `plugin:remove` restores
  core files and `openapi.yaml` byte for byte, and `plugin:doctor` reports unfinished integration.
  `plugin:pack` copies edits back into the registry for plugin authors.
- **Plugin kinds and templates.** Plugins are `feature`, `theme` (one at a time), `block`, or
  `template`; a template installs a set of plugins together or not at all, and
  `make init-project TEMPLATE=<name>` starts a project from one.
- **Official plugins:** `tags` and `comments` (organization-scoped, with code-owned resource-type
  seams, If-Match concurrency, and audit without content; comments notify @mentions through the
  notification starter); themes `theme-enterprise`, `theme-warm`, and `theme-midnight` for Web and
  Admin; blocks `block-dashboard-stats`, `block-data-table`, `block-settings-page`,
  `block-pricing-table`, `block-empty-state`, `block-auth-card`, `block-onboarding-steps`, and
  `block-landing-hero`; templates `knowledge-portal`, `saas-app`, and `internal-tool`.
- **`project:upgrade --to=<release>`** merges a newer FastBuild release into an initialized project:
  untouched files are replaced, edited ones merged three ways, local deletions kept, and both releases
  adapted to the project's module path and identity first.
- **`fastbuild mcp`** serves read-only project and plugin tools to coding agents over the Model
  Context Protocol. `plugin:search` understands sentences in any language and filters by `--kind`;
  `registry/evals/search-cases.tsv` holds the plugin-selection evaluation.
- **Community registries.** Any GitHub repository with a `registry/` can be a source; sources other
  than FastBuild releases and local directories need `--trust`.
- **Shared rate limiting.** `RATE_LIMIT_STORE=postgres` shares the global and authentication budgets
  across replicas through an UNLOGGED table with one atomic upsert per decision and hashed keys;
  `RATE_LIMIT_STORE_TIMEOUT` and `RATE_LIMIT_STORE_FAILURE=local|open|closed` control outages, and
  `ratelimit:prune` removes expired buckets (ADR 0015).
- **Plugins workflow** and `scripts/verify-plugin.sh`: every official plugin is installed into a copy
  of the checkout, integrated, built and tested on each half it touches, checked by `plugin:doctor`,
  and removed, on registry changes and nightly. Web registry items are type-checked, linted, and
  tested by `pnpm lint`; theme presets pass the Web and Admin contrast guards.
- `FASTBUILD_IGNORE_ENV_FILES=true` skips every env file layer for tools.
- The 1.0 compatibility promise in [`docs/VERSIONING.md`](docs/VERSIONING.md).

### Changed

- `merge-fragment` accepts `x-error-codes`, appended to the `ErrorCode` enum; the error-contract
  check counts error codes declared in a module's `errors.go`, so plugins never edit core files.
- `make init-project` removes `registry/` from new projects.
- Admin Console design tokens moved to `admin/src/styles/tokens.css`; the default muted and
  destructive text colors are slightly darker to meet WCAG AA contrast.
- Commands with `--format=json` no longer print a completion line after the JSON.
- CI runs only the checks a pull request can break; Node 24, PostgreSQL 15/17/18, containers,
  end-to-end, and the plugin matrix run after merge and nightly (see `docs/CI.md`). The unused
  `dev`/`dev-c` deployment sync workflow is removed, and no workflow writes to branches.
- The tracked-artifact check keeps the scaffold free of installed plugins and rejects unmerged
  `*.fastbuild-new` files and unresolved update conflict markers.

### Deprecated

- `plugin:list`, which lists external CLI commands, is renamed `command:list`; the old name remains
  an alias until a later minor release.

## v0.24.0 — 2026-10-11

### Changed

- **Luas is now FastBuild**, maintained at [`fastagi/fastbuild`](https://github.com/fastagi/zmail).
  The Go module is `github.com/fastagi/zmail/api`, the CLI is `fastbuild`, environment
  variables use the `FASTBUILD_` prefix, and API keys start with `fastbuild_`. See `UPGRADING.md`
  for the full mapping.

### Removed

- Offset pages (`page`) on `GET /v1/audit-logs` and `GET /v1/operator/audit-logs`, deprecated in
  v0.23.0. Both endpoints return keyset pages only; a `page` parameter returns
  `400 COMMON.INVALID_INPUT`. The Go `ListForUser`, `ListAuditLogs`, `FindByUserID`, and `FindAll`
  audit methods are gone with them.

## v0.23.0 — 2026-10-10

### Added

- `DB_QUERY_EXEC_MODE` opts into pgx statement caching (`cache_statement`) for deployments that
  migrate in a maintenance window; the default stays `simple_protocol`. See `api/docs/DATABASE.md`.
- `SERVER_DIAGNOSTICS_ADDR` serves Go runtime profiles on a separate loopback-only listener; off by
  default.
- Cursor pages for `GET /v1/audit-logs` and `GET /v1/operator/audit-logs`: send `cursor` (empty for
  the newest page) and follow `meta.next_cursor`. They skip the per-page `COUNT(*)`; on a million
  audit rows the first page served about 38 times more requests and deep pages fell from up to
  0.5 s to about 2 ms. The Admin Console audit page uses them.
- `AUDIT_WRITE_MODE` (`async` by default, or `sync`) and a `ShutdownModule` assembly seam that the
  HTTP kernel calls after draining requests and before closing the database.
- The nightly k6 baseline seeds one million audit rows and budgets keyset history reads.

### Changed

- Request audit records are written in batches after the response by default, raising write-request
  throughput 50–70%. A record can take about 50 ms to appear in history; graceful shutdown writes
  every queued record.
- The `(user_id, id)` audit index replaces the single-column `user_id` index.
- TypeScript 6 in Web and Admin; lucide-react 1.x; React 19.3 and the Admin TanStack, i18next, and
  Zod minor updates; `x/crypto`, `x/sync`, and `gin-contrib/cors` updates unlocked by Go 1.26.
  golangci-lint 2.14.0 in CI.
- `DB_MAX_IDLE_CONNS` now defaults to `DB_MAX_OPEN_CONNS` instead of 10. The small idle pool
  reopened PostgreSQL connections whenever concurrency dipped; under load, p99 latency on the
  starter read paths fell from about 100 ms to about 10–20 ms and throughput rose about 40%.

### Security

- Go 1.26.9 replaces Go 1.25.13, which no longer receives fixes, closing 13 standard-library
  advisories (html/template, net/http, and others); `golang.org/x/net` 0.60.0 closes four more.
- `seroval` 1.6.3 (critical and high advisories, reached through TanStack Query devtools) and
  `source-map-js` 1.2.2 are pinned through pnpm overrides.

### Deprecated

- Offset pages (`page`) on `GET /v1/audit-logs` and `GET /v1/operator/audit-logs`; use `cursor`.

### Fixed

- Profile, profile update, and password change answered any database failure with
  `404 USER.NOT_FOUND`; only a missing account does now, and other failures are server errors.

## v0.22.0 — 2026-10-04

### Added

- `make init-project` (`fastbuild project:init`) renames a fresh scaffold copy: Go module path, package
  and Compose project names, display name, repository URL, and the default starter selection for the
  API, Web, Admin, and `make dev`. It records the source version in `.fastbuild-project.json`.

- Tag-driven releases: pushing `vX.Y.Z` runs `release.yml`, which requires the tag on `main` with
  a changelog section, builds and scans both images, attests the dependency and image SBOMs, and
  publishes the GitHub release. `make release-check VERSION=vX.Y.Z` verifies `main` before tagging.
- [`docs/VERSIONING.md`](docs/VERSIONING.md) defines version numbers and the deprecation process.
- [`deploy/kubernetes`](deploy/kubernetes/README.md): a hardened kustomize reference baseline for
  the API, workflow worker, Web, the pre-deploy migration job, and per-starter workers and
  retention CronJobs, validated against Kubernetes 1.30.
- `make perf` and a nightly `perf.yml` run a k6 baseline against a release build and PostgreSQL,
  failing when login, readiness, profile, API key, or audit log reads leave their p95 budgets; see
  [`api/docs/PERFORMANCE.md`](api/docs/PERFORMANCE.md).
- `make:module` writes an OpenAPI fragment for the generated routes; `corepack pnpm
  merge-fragment` adds it to `contracts/openapi.yaml` without reformatting the file, so a new
  starter passes the two-way route check without hand-written contract entries.
- The starter table in `api/internal/modules/README.md` and the skill index are generated from the
  starter manifests and skill metadata (`make starter-catalog`,
  `render-skill-index.py --write`), and checks fail when either drifts.
- A Web Playwright smoke test signs in through the API adapter; `e2e.yml` runs it next to the
  Admin Console suite.
- An `api/.env.example` drift test fails when configuration reads a variable the example omits.

### Changed

- The starter-catalog and migration-review checks read the Go module path from `api/go.mod`, so
  they keep working after a rename.
- With `LOG_JSON=true`, every API log line is JSON: GORM query errors and slow queries are
  structured (`database.query_failed`, `database.slow_query`), `log/slog` records go through the
  platform logger, the start-up banner is suppressed, and server and worker start lines are
  structured events.

### Security

- The login subject budget counts failed sign-ins per account: a correct password clears it and
  the username and email of one account share it.
- Sessions record their sign-in audience; operator routes reject sessions from the public login.
- Password-reset lookup and delivery run after the response, so its timing no longer reveals
  whether an account exists.
- A production operator cookie name must keep the `__Host-` prefix; plugin discovery times out.

### Fixed

- The workflow worker's PostgreSQL queue metrics no longer stop reporting while the queue is
  empty; a NULL oldest-task timestamp failed the scan.

### Removed

- The deprecated `ROLE.NOT_FOUND` error code, announced in v0.21.0; access roles use
  `PERMISSION.ROLE_NOT_FOUND`.

## v0.21.1 — 2026-10-04

### Fixed

- The Web BFF answered an invalid notification filter with `422 COMMON.VALIDATION_FAILED`; it now
  returns `400 COMMON.INVALID_INPUT`, as the API does.
- The API Compose verification rolled back only the newest migration and so checked the wrong
  table once the workflow-task migration was added; it now rolls back through the starter's own
  migration. The Container workflow passes again.

## v0.21.0 — 2026-10-04

The first release since v0.20.0. It turns the Admin Console into an operator console, makes every
HTTP operation machine-checkable, and adds a one-command local stack.

### Added

- **One-command development.** `make dev` starts PostgreSQL in Docker and runs the API, the Web
  application, and the Admin Console on the host with every optional starter, migrations, seed data,
  and a seeded platform operator. A dev container covers Codespaces and local containers.
- **Platform operator console.** The optional `operator` starter issues an HttpOnly Admin session
  with Origin and CSRF enforcement. Operators manage users, read the global audit log, edit app
  settings, and see system status, and, with the matching starters, inspect organizations and
  members, diagnose and replay webhook deliveries, and review the notification delivery ledger.
- **Complete OpenAPI contract.** All 92 operations are described; the route check fails in both
  directions, and Web and Admin assert at compile time that their schemas accept every documented
  body.
- **End-to-end tests.** Playwright drives the Admin Console against the real API; CI starts the
  stack with `make dev`.
- **Durable task operations** (`workflow:tasks`, `retry`, `cancel`, `prune`), PostgreSQL durable
  tasks, `make:module` generating a wired starter, starter-owned error mappings, a shared
  `FakeMailer`, starter selection commands, bounded audit retention, and a static TanStack Admin
  shell.

### Changed

- Body validation failures return `422 COMMON.VALIDATION_FAILED` with field errors; invalid input
  and zero IDs return `400`, as the global contract always stated.
- Released migrations are frozen SQL checked against a golden schema; `make wire-check` guards the
  generated Wire graph.
- The Web setting, usage, and webhook pages tolerate a larger server catalog instead of failing.
- PostgreSQL is the only database; CI verifies PostgreSQL 15 through 18.
- Dependabot runs monthly with grouped security updates; CI cancels superseded runs.

### Security

- Next.js 16.3.8 (three remote-code-execution advisories), Go 1.25.13, grpc 1.83.2,
  `golang.org/x/crypto` 0.55.0, patched transitive npm packages, and a patched Web base image;
  `make dependency-scan` and the image scans report no open findings.
- User profile and sign-in writes are column-scoped, so a racing write can no longer restore an old
  password, re-enable a disabled account, or undelete one.
- Email sign-in resolves to the email owner, and new usernames cannot contain `@`.
- Operator routes reject foreign origins on every method; webhook targets in IPv6 transition ranges
  are rejected; CLI plugins load only from `PATH`.

### Removed

- Unused API packages (`pkg/support`, `pkg/utils`, legacy infra wrappers), the MySQL grammar, the
  domain event system and service locator, and obsolete examples.
