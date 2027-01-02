# Large Attachments (25 MiB per Message): Implementation Plan

Readiness: READY WITH RECORDED ASSUMPTIONS

Owner: the `mailbox` starter (API) owns every limit and stored byte; `contracts/mail/` joins it to
`web/`, the mail edge worker, and mail apps. This plan follows
[BUSINESS_IMPLEMENTATION_PLAN_STANDARD.md](../BUSINESS_IMPLEMENTATION_PLAN_STANDARD.md).

## 1. Executive Summary and Scope

**Outcome.** A member attaches up to 25 MiB of files to one message (Gmail's limit), sends it,
and the recipient mailbox on a Zmail instance receives it, lists it, downloads every file byte for
byte, and reads it in a mail app. Before this plan the limits were 4 MiB of attachments and 5 MiB
of raw inbound mail.

**Problem.** The 4 MiB limit is the largest gap between Zmail and Gmail for everyday mail. It was
set low because the bytes live in PostgreSQL `bytea` and every hop buffers a whole message.

**In scope.**

- The attachment limit of one message: 4 MiB to 25 MiB decoded, at most 10 files (unchanged).
- Raw inbound mail: 5 MiB to 40 MiB, the size that carries a 25 MiB attachment set after base64
  (34.3 MiB) with headers and bodies, and the limit Amazon SES applies in both directions.
- Mail apps: IMAP sources up to 40 MiB, SMTP submission `SIZE` 8 MiB to 40 MiB.
- Request-size, timeout, and memory bounds on every hop of a large message.
- Provider size caps: a message a provider cannot carry fails with a documented error before any
  upload to that provider.
- Web composer: the new limit, its copy in both locales, and upload progress while sending.

**Non-goals.**

- Moving attachment and source bytes out of PostgreSQL (see ruling R1; recorded as a follow-up).
- Chunked or resumable upload, draft-time upload, or sending in the background. Sending stays one
  synchronous JSON request.
- Links to cloud files for anything larger than 25 MiB (Gmail's Drive hand-off).
- External mailbox sync (`external_mail_imap.go`, Gmail, Outlook): its 5 MiB message bound and its
  command and session memory budgets are unchanged; it gets its own constant.
- Per-mailbox storage quotas.
- The transactional and broadcast lanes: they accept no attachments today and still do not.

**Deployable units.** `api/` (limits, middleware, transports, gateways, one migration), `web/`
(BFF limits and timeouts, composer limit, copy, progress), `deploy/` (edge worker limit, self-host
memory defaults), `contracts/` (four mail contracts and `openapi.yaml`).

**Success signal.** On a local stack a 20 MiB file is attached in the composer, sent, delivered
back through a signed inbound request, listed, downloaded with an identical SHA-256, and fetched
whole over IMAP; a 26 MiB set is refused with `MAILBOX.MESSAGE_INVALID`, and a 41 MiB raw
delivery with `MAILBOX.INBOUND_TOO_LARGE`.

## 2. Rulings

| # | Ruling |
|---|---|
| R1 | **Bytes stay in PostgreSQL `bytea` in this slice.** Reasons are in section 2.1. Object storage is the recorded follow-up with its entry conditions. |
| R2 | `domain.MaxMailAttachmentBytes` = 25 MiB (26 214 400), the decoded total of the files a sender attaches to one message. |
| R3 | `mailbox.MaxInboundBytes` = 40 MiB (41 943 040) raw. Inbound files are never cut by size: the inbound parser bounds attachments by `MaxInboundBytes`, because raw mail of that size can carry slightly more than 25 MiB decoded. A sender-side request that reuses such files (forward) is still held to R2. |
| R4 | `domain.MailClientMaxSourceBytes` = 40 MiB and `domain.MailClientMaxSubmissionBytes` = 40 MiB. A submission is still parsed strictly: more than 25 MiB of attachments answers `552 5.3.4`. |
| R5 | External mail sync keeps a 5 MiB bound through its own constant `externalMailMaxMessageBytes`; it no longer follows `MaxInboundBytes`. |
| R6 | The global API body limit stays 10 MiB (`MIDDLEWARE_BODY_LIMIT_MB`). Only the two send routes (36 MiB) and the two inbound routes raise it. They are registered by method and path pattern in `middleware.DefaultLargeBodyRoutes` (`LargeBodyRoutes.Allow`), which the global body limit middleware consults for the matched route; no route can be raised past `middleware.MaxRaisedBodyLimit` (64 MiB). The inbound routes are registered at that ceiling so the handler, not the middleware, refuses a message over 40 MiB with its own code. Every other route refuses a declared length above the global limit at once with `413 COMMON.REQUEST_TOO_LARGE`, as before. A first draft used a route middleware (`RaiseBodyLimit`); the end-to-end run showed it cannot work, because this router runs route middleware inside the route's handler. |
| R7 | Large bodies are charged to process-wide byte budgets, applied by the global body limit middleware through `middleware.DefaultLargeBodyRoutes` (route middleware in this router runs inside the route's handler and cannot hold anything for the length of the request). **Sends** (two routes, behind a session or key) share `MAILBOX_LARGE_BODY_BUDGET_MB` (default 64, range 40 to 4096) and take their declared length before the handler runs. **Inbound deliveries** (two routes, no session) have their own `MAILBOX_INBOUND_BODY_BUDGET_MB` (default 64, same range) and are registered deferred: the handler first refuses what needs no body (declared length over 40 MiB, inbound mail off, signature header missing, malformed, not an HMAC-SHA256 in hex, or stale, recipient header missing or not an address), then calls `middleware.AdmitLargeBody`, and only then may the body be read. A caller without a session can therefore hold inbound room only, and only with well-formed fresh headers; it can never make a send wait. A request over 1 MiB that cannot get its share within 10 s answers `503 COMMON.SERVICE_UNAVAILABLE` with `Retry-After: 5`. The send default was lowered from the first draft's 128 after measurement (ten concurrent sends and deliveries at the limits peaked near 1 GiB of API memory with one shared 128 MiB budget). The server's `SERVER_READ_TIMEOUT` (60 s) stays as it is: it bounds how long any body, including a slow inbound one, can hold room, and means a direct API client needs about 5 Mbit/s to upload a message at the limit; this is documented, not changed, because the timeout guards every route. |
| R8 | Providers have their own caps: Cloudflare Email Sending 25 MiB per encoded message, Amazon SES 40 MB (40 000 000 bytes) per encoded message. Each transport measures the encoded message before any network call and refuses a larger one with `transport.message_too_large` (permanent, never uploaded). Under the `cloudflare_then_ses` and `round_robin` policies the other provider is tried, as for a quota refusal. When no provider can carry it the message is stored `failed` with that failure code and the request answers `413 MAILBOX.MESSAGE_TOO_LARGE`. With Cloudflare alone the practical ceiling is about 18 MiB of files; the contract says so. |
| R9 | One provider call gets the configured `MAILBOX_REQUEST_TIMEOUT` plus one second per MiB of request payload, still inside the request deadline (180 s by default). |
| R10 | IMAP gateway: the count of concurrently held sources (`DefaultMaxSourceFetches`) drops from 32 to 8, which bounds held sources at 320 MiB at the 40 MiB limit without a second mechanism; the source cache stays 64 MiB. SMTP gateway: concurrent `DATA` bodies share a byte budget of 256 MiB, taken by the declared `SIZE` (the whole limit when none is declared). |
| R11 | Migration `2027_01_13_090000_raise_mail_size_limits`: the `mail_message_sources` size CHECK goes from 5 242 880 to 41 943 040, and `mail_attachments.content` and `mail_message_sources.raw` are set to `STORAGE EXTERNAL`. No row is rewritten and no backfill is needed. |
| R12 | Web: `MAIL_ATTACHMENTS_MAX_BYTES` = 25 MiB, send body limit 36 MiB, attachment download limit 40 MiB (R3), the send and download routes use the 120 s upstream timeout, the browser send request has a 10 minute timeout and reports upload progress, shown as a percentage on the send control. Copy: `compose.attachHint` says 25 MB in both locales; `MAILBOX.MESSAGE_TOO_LARGE` gets its own message. |
| R13 | Edge worker `MAX_RAW_BYTES` = 25 MiB: Cloudflare Email Routing itself refuses larger mail, and a Worker has 128 MB of memory. Edges without that cap (the signed inbound route called directly, SES inbound) may deliver up to 40 MiB. |
| R14 | Self-host Compose: the API container default memory rises from 512 MiB to 1 GiB and sets `GOMEMLIMIT` to 800 MiB, so the garbage collector works before the container limit. |

### 2.1 Storage decision: `bytea` now, object storage later

ADR 0016 (point 4) expected the bytes to move to object storage before the limit rises. The
decision here is to raise the limit on `bytea` and to keep object storage as a separate slice.
Each consideration:

| Consideration | `bytea` (chosen) | Object storage |
|---|---|---|
| Memory per request | A send holds the JSON body (34 MiB at the limit), the decoded files (25), the provider payload (34 to 46) and the driver's write buffer (25). A download holds the file once. None of this depends on where the bytes rest: the provider APIs take one in-memory payload and sending is synchronous. R7 and R10 bound the total. | The same buffers, minus the driver's write buffer. Streaming a download would save one copy of at most 40 MiB. |
| Backup size | `pg_dump` carries every byte, as today; a deployment with much large mail has a larger dump and more WAL. The backup tool already verifies attachment digests in SQL. | Smaller dump, but the backup then needs a second, non-transactional artifact (the object root or bucket) and a consistency rule between the two. |
| IMAP gateway cache | Unchanged design; the count of concurrently held sources is lowered (R10). A source read from `bytea` with `STORAGE EXTERNAL` can later be sliced in SQL for partial fetches. | Same cache; partial fetch would use ranged reads. |
| Migration of existing rows | None. The CHECK is widened; rows are untouched. | Every existing row must be copied out and verified, with a dual-read period. |
| Deletion and consistency | One transaction; foreign keys cascade. | Message deletion cascades in SQL in six places and through foreign keys; object deletion would need a tombstone table, a worker, and a reconciliation job (`ObjectStore` has no listing). |
| Deployment | No new dependency. Self-host Compose and the current production have `OBJECT_STORAGE_DRIVER=disabled`. | Every mailbox deployment must configure and back up an object store first; a release that requires it cannot roll out without operator action. |

The move to object storage buys backup size and database size, not request memory, and it costs a
data migration and a new failure mode (rows without objects). It is not required for correctness
at 25 MiB: PostgreSQL stores a `bytea` value of up to 1 GiB and a 40 MiB value is one TOAST
write. The follow-up slice starts when either holds: stored mail bytes of one deployment pass
50 GiB, or a backup run no longer fits its window. Its design is fixed by this plan only as far as
the seam: all reads and writes of file and source bytes already pass through
`createAttachments`, `FindMessageAttachment`, `createMessageSource`, and `FindMessageSource`.

## 3. Actors and Access Surfaces

| Actor | Goal | Entry points | Read scope | Mutation scope | Approval boundary | Denial behavior |
|---|---|---|---|---|---|---|
| Mailbox member | Send and download large files | Web composer, session send route, attachment download route | Mailboxes their access allows | Sends from mailboxes with `send` access | None | Unchanged: `404 MAILBOX.NOT_FOUND` style non-disclosure, `403` for a missing feature |
| API key holder | Send large files programmatically | API-key send route (`outbound_mail_messages.store`) | Own organization, key scopes | `mail:send` scope | None | Unchanged |
| Mail edge | Deliver raw inbound mail | Signed inbound routes | None | Creates inbound messages for a known recipient | HMAC signature | `401 MAILBOX.INBOUND_SIGNATURE_INVALID`, `413 MAILBOX.INBOUND_TOO_LARGE` |
| Mail app user | Read and submit mail | IMAP and SMTP gateways with an app password | Mailboxes their access allows | Submits from their own addresses | None | IMAP `NO`, SMTP `552 5.3.4` for size |
| Operator | Size the deployment | Environment, Compose | Not applicable | `MAILBOX_LARGE_BODY_BUDGET_MB`, `MIDDLEWARE_BODY_LIMIT_MB`, container memory | None | Startup validation error |

No role, scope, or ownership rule changes. Size checks run after authentication on the send
routes; on the inbound routes the body must be read before the signature can be verified, which
is why R7 applies there before the read.

## 4. End-to-End Workflows

### 4.1 Send with large attachments

```text
Browser            Web BFF                 API                         Provider
  | encode files      |                       |                            |
  | JSON <= 36 MiB -->| length check (36 MiB) |                            |
  |  (progress)       | shape check           |                            |
  |                   | forward, 120 s ------>| large route, 36 MiB        |
  |                   |                       | take byte budget (R7)      |
  |                   |                       | bind, decode, validate R2  |
  |                   |                       | tx: lane lock, quota,      |
  |                   |                       |     message + files        |
  |                   |                       | measure encoded size (R8)  |
  |                   |                       | send, timeout R9 --------->|
  |                   |                       | record outcome, events     |
  |<-- 201 / error ---|<----------------------|                            |
```

1. Preconditions: an authenticated member with `send` access; at most 10 files, 25 MiB decoded.
2. The composer refuses a set over the limit before encoding; the BFF refuses a body over 36 MiB
   with `413 COMMON.REQUEST_TOO_LARGE`; the API is authoritative for the decoded total.
3. Records: one `mail_messages` row and one `mail_attachments` row per file, in the existing send
   transaction. No new state.
4. Rejections: over the count or size limit `422 MAILBOX.MESSAGE_INVALID` (nothing stored); no
   provider can carry it `413 MAILBOX.MESSAGE_TOO_LARGE` (stored `failed`); budget exhausted
   `503 COMMON.SERVICE_UNAVAILABLE` (nothing stored, retry).
5. Timeout: the API request deadline (180 s) and the BFF upstream timeout (120 s). A send whose
   answer is lost is replayed safely with the idempotency key, whose fingerprint covers the files.
6. Queued and scheduled sends load the files from the stored rows when the worker delivers them;
   the same provider cap applies then and records the same failure code.

### 4.2 Receive large inbound mail

1. The edge posts the raw message with its signature headers. The route's registered limit and the
   byte budget run first.
2. The handler reads at most 40 MiB + 1 byte; more is `413 MAILBOX.INBOUND_TOO_LARGE`.
3. The service verifies the signature, parses the message, and stores the message, its files, and
   its source in one transaction, deduplicated as before.
4. A `503` from the budget is retried by the edge (the worker already defers on `5xx`).

### 4.3 Download and mail app fetch

A download reads one file row and streams it from memory; the BFF accepts up to 40 MiB with a
120 s timeout. An IMAP `FETCH` of a body takes a source slot and the message's size from the
byte budget, reads the stored source or rebuilds it, and refuses one above 40 MiB as before.

## 5. Module Decomposition

| Module | Responsibility | Inputs | Outputs | Data ownership | Dependencies | Consumers | Priority |
|---|---|---|---|---|---|---|---|
| `mailbox` (API starter) | Mail size limits, storage of files and sources, send and receive | Send requests, inbound deliveries, gateway commands | Messages, files, sources, errors | `mail_attachments`, `mail_message_sources` (sole writer) | `mailtransport`, body-limit middleware | Web, API keys, edge, mail apps | 1 |
| `mailtransport` (infrastructure) | Provider size caps and payload-scaled timeouts | `Message` | `Result` or `Error{Code: transport.message_too_large}` | None | Provider HTTP APIs | `mailbox` | 1 |
| Body-limit middleware (infrastructure) | Global limit, per-route raise, byte budget | HTTP requests | `413`, `503`, or the bounded body | None | None | Every route | 1 |
| Mailbox Web feature | Composer limit, BFF limits and timeouts, progress, copy | User files | Send request | None | Mail contract | Members | 2 |
| Edge worker (deploy) | Pre-upload size refusal | Routed mail | Signed delivery or bounce | None | Inbound contract | Mail edge | 3 |

Exclusions: no module gains a route, a table, or an event. The asset module and the object store
are not touched.

## 6. Domain Model and Persistence

No entity, attribute, relationship, or lifecycle changes. Values and units:

| Value | Before | After | Unit and meaning |
|---|---|---|---|
| `MaxMailAttachmentBytes` | 4 194 304 | 26 214 400 | Bytes, decoded, all files a sender attaches to one message |
| `MaxInboundBytes` | 5 242 880 | 41 943 040 | Bytes, raw RFC 5322 inbound message |
| Inbound attachment bound | 4 194 304 | 41 943 040 | Bytes, decoded, all files parsed from one inbound message |
| `MailClientMaxSourceBytes` | 5 242 880 | 41 943 040 | Bytes, source served to a mail app |
| `MailClientMaxSubmissionBytes` | 8 388 608 | 41 943 040 | Bytes, SMTP `SIZE` |
| `externalMailMaxMessageBytes` | 5 242 880 (shared) | 5 242 880 (own constant) | Bytes, one synced external message |

**Migration `2027_01_13_090000_raise_mail_size_limits`** (owner: `mailbox`).

- Up: drop `chk_mail_message_sources_size` and add it again as
  `CHECK (size = octet_length(raw) AND size BETWEEN 1 AND 41943040)`. Validation reads only the
  stored length of each value, not its bytes. `ALTER TABLE ... ALTER COLUMN ... SET STORAGE
  EXTERNAL` for `mail_attachments.content` and `mail_message_sources.raw`: new values skip the
  compression attempt, which is wasted on already compressed files; existing rows are not
  rewritten.
- Down: restore `STORAGE EXTENDED` and the 5 242 880 CHECK as `NOT VALID`, so a rollback succeeds
  while larger sources exist; they stay readable and new ones are refused.
- `mail_attachments` keeps `chk_mail_attachments_size`; it has no upper bound in SQL and needs none.
- No seed data. Retention and deletion are unchanged: files and sources are deleted with their
  message.

## 7. State Machine

No state is added. The outbound message lifecycle gains one failure reason on an existing
transition:

| Current state | Command or trigger | Guard | Next state | Actor | Side effects | Failure |
|---|---|---|---|---|---|---|
| attempt started (stored) | provider send | encoded size fits a provider the policy allows | `sent` | API | delivery events, webhooks | Unchanged provider failures |
| attempt started (stored) | provider send | encoded size fits no allowed provider | `failed`, `failure_code = transport.message_too_large` | API | failure event as for any refused send | `413 MAILBOX.MESSAGE_TOO_LARGE` |
| `queued` | worker delivery | same two guards | `sent` or `failed` | Worker | same | Recorded on the message |

A repeated request with the same idempotency key replays the stored message in either state.

## 8. HTTP Contract

Owning files: `contracts/mail/INBOX.md` (send, download), `contracts/mail/DELIVERY.md` (inbound),
`contracts/mail/GATEWAY.md` (mail apps), `contracts/mail/EXTERNAL_MAIL.md` (unchanged bound,
reworded), `contracts/openapi.yaml`. Request and response shapes do not change.

### `POST /v1/mailboxes/{mailbox_id}/messages` (and the API-key route `outbound_mail_messages.store`)

- Owner: `mailbox`. Consumers: Web composer, API keys.
- Limits: body at most 36 MiB; at most 10 files; 25 MiB decoded in total; each file non-empty.
- Timeout: 180 s request deadline; one provider call `MAILBOX_REQUEST_TIMEOUT` + 1 s per MiB.

```text
COMMAND SendMailMessage(actor, path.mailbox_id, request, idempotency_key)

BIND actor FROM authenticated_context
REQUIRE declared_length <= 36 MiB ELSE COMMON.REQUEST_TOO_LARGE
REQUIRE byte_budget.acquire(declared_length, wait 10 s) ELSE COMMON.SERVICE_UNAVAILABLE
VALIDATE request AGAINST send schema
REQUIRE actor MAY send IN mailbox ELSE MAILBOX.NOT_FOUND
REQUIRE count(request.attachments) <= 10 ELSE MAILBOX.MESSAGE_INVALID
REQUIRE sum(decoded_size(request.attachments)) <= 26214400 ELSE MAILBOX.MESSAGE_INVALID
DERIVE fingerprint = hash(recipients, subject, bodies, attachment digest)

BEGIN TRANSACTION mailbox
  LOCK send lane OF organization
  REQUIRE idempotency_key HAS NOT BEEN COMMITTED
    ELSE RETURN stored message (same fingerprint) or MAILBOX.IDEMPOTENCY_CONFLICT
  REQUIRE send quota allows recipients ELSE MAILBOX.SEND_LIMIT_REACHED or queue
  INSERT message
  INSERT one attachment row per file
COMMIT

AFTER COMMIT
  DERIVE encoded_size = size of the provider payload
  FOR provider IN providers allowed by the organization policy, in policy order
    IF encoded_size > provider.max_message_bytes THEN CONTINUE
    send with timeout = MAILBOX_REQUEST_TIMEOUT + 1 s per MiB
  IF no provider could carry it
    UPDATE message SET status = failed, failure_code = transport.message_too_large
    RETURN 413 MAILBOX.MESSAGE_TOO_LARGE
  UPDATE message SET status, provider ids, events

RETURN 201 message summary without file content
```

| Condition | HTTP status | `error_code` | Disclosure rule | Retryable |
|---|---:|---|---|---|
| Body over 36 MiB | 413 | `COMMON.REQUEST_TOO_LARGE` | None | After correction |
| More than 10 files, over 25 MiB decoded, unusable entry | 422 | `MAILBOX.MESSAGE_INVALID` | Field-neutral | After correction |
| No allowed provider carries the encoded message | 413 | `MAILBOX.MESSAGE_TOO_LARGE` | No provider detail; message stored `failed` | After correction |
| Byte budget not available in 10 s | 503 | `COMMON.SERVICE_UNAVAILABLE` | None; `Retry-After: 5` | Yes |
| Provider refused or unreachable | 502 | `MAILBOX.DELIVERY_FAILED` | Unchanged | Unchanged |

Success: `201` with the message summary (`202` for a scheduled send), attachments as metadata
only, committed and immediately readable.

### `POST /v1/inbound-mail-messages` (and the per-connection inbound route)

- Owner: `mailbox`. Consumer: mail edge. Authentication: HMAC over timestamp, recipient, raw body.
- Limits: raw body at most 40 MiB.

```text
COMMAND ReceiveInboundMail(edge, headers, raw)

REQUIRE declared_length <= 40 MiB ELSE MAILBOX.INBOUND_TOO_LARGE
REQUIRE byte_budget.acquire(declared_length, wait 10 s) ELSE COMMON.SERVICE_UNAVAILABLE
REQUIRE size(raw) <= 41943040 ELSE MAILBOX.INBOUND_TOO_LARGE
REQUIRE signature MATCHES (timestamp, recipient, raw) ELSE MAILBOX.INBOUND_SIGNATURE_INVALID
LOAD mailbox FROM mailbox USING recipient ELSE MAILBOX.INBOUND_RECIPIENT_UNKNOWN
DERIVE message, files FROM raw (files bounded by 41943040 decoded in total, at most 10)

BEGIN TRANSACTION mailbox
  REQUIRE dedupe key HAS NOT BEEN COMMITTED ELSE RETURN 200 duplicate
  INSERT message, files, source
COMMIT

RETURN 201 {id, duplicate: false}
```

| Condition | HTTP status | `error_code` | Retryable |
|---|---:|---|---|
| Raw message over 40 MiB | 413 | `MAILBOX.INBOUND_TOO_LARGE` | No (bounce) |
| Byte budget not available in 10 s | 503 | `COMMON.SERVICE_UNAVAILABLE` | Yes (edge defers) |
| Other conditions | Unchanged | Unchanged | Unchanged |

The declared-length refusal on the inbound routes keeps the documented
`MAILBOX.INBOUND_TOO_LARGE` code up to the 64 MiB ceiling of R6; above the ceiling the global
middleware answers `413 COMMON.REQUEST_TOO_LARGE`, which the edge also treats as a bounce.

### Attachment download (query)

```text
QUERY DownloadAttachment(actor, mailbox_id, message_id, attachment_id)

BIND actor FROM authenticated_context
REQUIRE actor MAY view message IN mailbox ELSE MAILBOX.MESSAGE_NOT_FOUND
LOAD file FROM mailbox USING (message_id, attachment_id)
RETURN 200 bytes, Content-Length, application/octet-stream, attachment disposition
```

Unchanged except size: one file is at most 40 MiB. No pagination applies.

### Mail apps (`GATEWAY.md`)

IMAP serves a source of at most 40 MiB; a larger one is skipped in the `FETCH` as before. SMTP
advertises `SIZE 41943040`; a larger message is `552 5.3.4`; more than 25 MiB of attachments in an
accepted message is `552 5.3.4` from the strict parser.

## 9. Authorization Matrix

| Capability | Mailbox member | API key | Mail edge | Mail app user |
|---|---|---|---|---|
| Send up to 25 MiB of files | Mailboxes with `send` access | Organization scope, `mail:send` | Forbidden | Own addresses through SMTP |
| Download a file up to 40 MiB | Messages they may view | Forbidden (no route) | Forbidden | Through IMAP source |
| Deliver raw mail up to 40 MiB | Forbidden | Forbidden | Signed deliveries only | Forbidden |

Row-level rules are unchanged. The API stays authoritative; the composer check is convenience.

## 10. Cross-Module Data Flow, Events, and Asynchronous Work

No event, outbox entry, or job is added. Existing derived records keep their triggers:

| Trigger | Source record | Generated record/action | Owner | Idempotency key | Failure recovery |
|---|---|---|---|---|---|
| Send committed | `mail_messages` | Delivery events, webhooks | `mailbox` | Message id + event | Unchanged |
| Inbound stored | `mail_messages` | Notifications, triage enqueue | `mailbox` | Dedupe key | Unchanged |

Scheduled and queued sends (`mail:send-queue` worker) read files from `mail_attachments` when
they deliver; a worker process holds one message at a time, so its memory is one message.
Not applicable: new schedules, leases, or retries.

## 11. Browser-Surface Plan

- Route and feature: the console composer (`web/src/features/mailbox`), no new route.
- Adapter: the existing mailbox BFF. `maxSendBodyBytes` 36 MiB; the send and attachment download
  routes pass `timeoutMs: 120000`; download `maxResponseBytes` 40 MiB.
- Mutation: `mailboxService.send` takes an optional `onUploadProgress` and a 10 minute request
  timeout; `useSendMailMessage` forwards it. Cache invalidation is unchanged.
- States: over the limit before send, the hint turns to the error color and sending is blocked
  (existing behavior at the new number); while sending, the send control shows the upload
  percentage (`compose.sendingProgress`); `MAILBOX.MESSAGE_TOO_LARGE` shows
  `errors.messageTooLarge`; `COMMON.REQUEST_TOO_LARGE` and `503` keep their existing copy.
- Localization: `compose.attachHint`, `compose.sendingProgress`, `errors.messageTooLarge` in
  `en-US.ts` and `zh-Hans.ts`.
- Mock BFF parity: the mock store applies the same `attachmentsWithinLimits` constant.
- Accessibility: the progress text is in the existing live status of the send control; no new
  control is added.

## 12. Security, Privacy, and Audit

- Abuse: the larger unauthenticated read on the inbound routes is bounded by R6 (40 MiB per
  request) and R7 (its own 64 MiB budget by default, taken only after the header checks). The larger limit of the send routes applies before
  authentication, but nothing of the body is read until the handler binds it, after authentication.
- No new personal data, secret, storage key, or public DTO field. File content never appears in
  logs: GORM runs with parameterized-query logging and the transports log codes only.
- Downloads stay opaque (`application/octet-stream`, `nosniff`, sandbox CSP).
- No audit event is added; a failed send is already visible on the message.

## 13. Observability and Operations

- Logs: `mailbox.large_body_budget_exhausted` (route name, declared bytes) when R7 answers `503`;
  the existing `imap_gateway.source_too_large` keeps its meaning at the new bound.
- Failure code `transport.message_too_large` appears in message events and send metrics like any
  other failure code.
- Operations: `api/.env.example`, `api/docs/CONFIGURATION.md`, and `api/docs/MIDDLEWARE.md`
  document `MAILBOX_LARGE_BODY_BUDGET_MB`, `MAILBOX_INBOUND_BODY_BUDGET_MB` and the raised routes; `deploy/self-host` raises the API
  memory default (R14); the root `UPGRADING.md` records the migration and the memory advice.
- Rollback: redeploying the previous release is safe after the migration's Down (larger rows stay
  readable). Safe degradation: lowering `MAILBOX_LARGE_BODY_BUDGET_MB` to 40 serializes large
  requests without refusing any single one.

## 14. Test and Verification Strategy

| Concern | Proof |
|---|---|
| Attachment total at, and one byte over, 25 MiB | `attachment_test.go` unit test |
| Inbound parse keeps a 25 MiB file; strict parse refuses over 25 MiB | `mime` unit tests |
| Inbound raw at and over 40 MiB | Service and handler tests |
| `LargeBodyRoutes`, ceiling, budget wait and `503` | Middleware unit tests |
| Provider caps, failover on too-large, payload-scaled timeout | `mailtransport` unit tests |
| `transport.message_too_large` maps to `413 MAILBOX.MESSAGE_TOO_LARGE` | Service and error-mapping tests |
| Migration Up/Down, CHECK accepts 40 MiB and refuses more, golden schema | Disposable PostgreSQL |
| 20 MiB file stored and read back identical | Disposable PostgreSQL repository test |
| IMAP source byte budget | `imapgateway` unit tests |
| Web limits, BFF body limit, hint copy, progress forwarding | Vitest |
| Contract and generated types | `make contract-check` |
| Whole flow with a 20 MiB file | Local stack: Web BFF send, signed inbound, list, download SHA-256, IMAP fetch |

Commands: `go test ./internal/modules/mailbox/... ./internal/infra/mailtransport/...
./internal/infra/middleware/... ./database/...` with `FASTBUILD_TEST_POSTGRES_DSN`;
`corepack pnpm type-check`, `lint`, `vitest run` in `web/`; `make contract-check`;
`make route-catalog-check`.

## 15. Delivery Plan

1. **API limits and safety** (critical path): constants, `LargeBodyRoutes` and budget, routes,
   transports (caps, failover, timeout), error code, gateways, migration and golden schema, tests.
2. **Contracts**: the four mail contracts, `openapi.yaml`, generated types, `contract-check`.
3. **Web**: constants, BFF limits and timeouts, progress, copy, tests.
4. **Deploy and docs**: edge worker and its README, self-host Compose, API docs, ADR 0016 note.
5. **End-to-end proof** on a private local stack with a 20 MiB file.

Slices 2 to 4 depend on 1 only for the numbers and can be reviewed independently. Rollback of any
slice is a revert; the migration's Down is described in section 6. No feature flag: the limits are
constants of the contract.

## 16. Acceptance Criteria

- Given 25 MiB of files, when a member sends, then the API stores the message and hands it to a
  provider that can carry it.
- Given 25 MiB + 1 byte of files, when a member sends, then `422 MAILBOX.MESSAGE_INVALID` and
  nothing is stored.
- Given a 20 MiB file and only Cloudflare allowed, when a member sends, then the message is stored
  `failed` and the answer is `413 MAILBOX.MESSAGE_TOO_LARGE`.
- Given a signed 40 MiB raw message, when the edge delivers it, then `201`; one byte more is
  `413 MAILBOX.INBOUND_TOO_LARGE`.
- Given a stored 20 MiB file, when it is downloaded through the Web BFF or fetched over IMAP,
  then the bytes equal the bytes sent.
- Given more concurrent large requests than the byte budget, when they arrive, then the excess
  waits and, after 10 s, answers `503` with `Retry-After`.

## 17. Readiness, Recorded Assumptions, and Open Decisions

Open decisions: none that block this slice.

Assumptions:

- Amazon SES counts its 40 MB cap in decimal megabytes; the transport uses 40 000 000 bytes.
- Cloudflare Email Sending counts its 25 MiB cap on the encoded message; the transport estimates
  it from the base64 size of the files plus bodies and headers.
- Deployments run the API with at least 1 GiB of memory once they accept 25 MiB mail.

Follow-ups (not in this slice): object storage for file and source bytes (entry conditions in
section 2.1); streaming downloads; storing inbound files once instead of as source plus decoded
rows; per-mailbox storage quotas; external mail sync size.
