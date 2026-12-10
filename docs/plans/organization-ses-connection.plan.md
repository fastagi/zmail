# Organization Amazon SES Connection

## 1. Executive Summary

An organization owner or admin connects the organization's own Amazon SES account with an access
key, a region, and an optional configuration set. Zmail checks the credentials with SESv2
`GetAccount` before it stores them, encrypts them at rest, and never returns them. The owner then
binds one or more of the organization's connected domains to the connection. Each binding requires
an SES identity for that domain that is verified for sending. From then on all outbound mail from a
bound domain goes through the organization's SES account. This covers personal, broadcast,
transactional, and worker-dispatched sends. The instance's providers and the organization's
operator-selected outbound policy no longer apply to that domain.

This is the SES counterpart of the per-organization Cloudflare connection
(`/v1/mail-cloudflare-connection`, [organization-cloudflare.md](organization-cloudflare.md)). It
reuses that design's rules: one connection per organization, encrypted credentials, the domain
binding overrides the instance transport, and an unusable connection fails closed with no fallback to
platform credentials.

Success signal: an owner pastes a working IAM access key and sees the account's sending status and
quota. They bind `mail.example.com` once its identity is verified in their SES account. A message sent
from `team@mail.example.com` then shows provider `ses` in the outbound log, and the SES console of
the organization's own account shows it. Disconnecting is refused while a domain is still bound.

### Scope

- API: a connection lifecycle (read, connect or rotate, check, disconnect), domain binding and
  unbinding, the send-path override, audit records, rate limits, and a migration.
- Contract: a new section in `contracts/mail/DOMAINS.md`, new routes and error codes in
  `contracts/MAILBOXES.md`, and OpenAPI operations with regenerated Web and Admin clients.
- Web: an "Own Amazon SES account" panel on the organization's domain settings with a connect form,
  masked status, a verification result, domain binding, and disconnect, in en-US and zh-Hans.

### Non-goals (first version)

- Delivery, bounce, and complaint events from the organization's account. Zmail's SNS endpoint
  verifies the instance topic only. Bounces stay visible in the organization's own SES console.
- Creating or managing SES identities, DKIM, or MAIL FROM in the organization's account. The
  organization verifies its domain in AWS itself. Zmail only reads the identity status.
- Receiving through the organization's SES account. Inbound routing stays as it is today.
- Temporary credentials (`ASIA…` keys with session tokens), IAM role assumption, and custom endpoints.
- More than one SES connection per organization, or per-mailbox provider choice.
- Admin Console changes. Operators already see organization outbound policy. Showing the binding
  in Admin is optional and is deferred.

## 2. Actors and Access Surfaces

| Actor | Surface | May |
|---|---|---|
| Organization `owner` / `admin` | Web domain settings → Go API | Read the masked connection, connect or rotate, check, disconnect, bind and unbind domains |
| Organization `member` | Web domain settings | Sees in the domain list whether a domain sends through the organization's SES account (`ses_connection_bound`). Has no connection routes (`403 PERMISSION.DENIED`) |
| Mail sender (session, API key, workers) | Existing send paths | Unchanged. A send whose From domain is bound goes through the organization's SES connection |
| Platform operator | Admin Console | Unchanged. The organization outbound policy does not affect bound domains |

Every route requires `auth` and `organization_context`. The API's `managerScope` enforces the
manager role (`Role.CanManageOrganization`), matching the Cloudflare connection.

## 3. Ownership and Module Decomposition

- **mailbox module (API)** owns the connection, its secrets, domain binding, and provider selection.
  New files: `ses_connection.go` (model, store, service), `ses_connection_handler.go` (DTOs and
  handlers), and their tests. The repository is the mailbox `repository` behind an optional
  `sesConnectionStore` seam, like `cloudflareStore`.
- **mailtransport (infra)** owns the SESv2 calls. A new file, `ses_connection_probe.go`, adds the
  signed `GetAccount`, `GetEmailIdentity`, and `GetConfigurationSet` reads and classifies their
  errors. Sends use the existing exported `mailtransport.NewSES(config.MailboxConfig{...})` with the
  connection's credentials. `ses.go` is not edited.
- **domainsetup repository** maps the new `mail_domains.ses_connection_id` column into
  `domain.MailDomain.SESConnectionID`. `UpdateDomain` writes an explicit column list, so setups and
  checks never overwrite the binding.
- **Web mailbox feature** owns the panel, its service and hooks, and a fixed BFF route that forwards to
  the API backend only.

## 4. Domain Model and Vocabulary

- **SES connection**: one per organization. Fields: opaque `id` (uuid), `region`, encrypted access key
  ID, encrypted secret access key, the access key's last four characters (for the mask), an optional
  `configuration_set`, the last verified account snapshot (`sending_enabled`, `production_access`,
  `enforcement_status`, `max_24_hour_send`, `max_send_rate`), `verified_at`, `created_by`,
  `created_at`, and `updated_at`.
- **Binding**: `mail_domains.ses_connection_id` references the organization's connection. A bound
  domain is one whose outbound mail is sent through the connection.
- **Masked key**: `AKIA` + `************` + last four characters, for example `AKIA************WXYZ`.
  The full key ID is never returned. The secret is never returned in any form.

Invariants:

1. An organization has at most one connection (`UNIQUE (organization_id)`).
2. A domain can be bound only to a connection of its own organization. The service checks this, and
   the send path checks it again.
3. A connection with bound domains cannot be deleted. The API returns
   `409 MAILBOX.SES_CONNECTION_IN_USE`, and a database foreign key without cascade enforces the same rule.
4. Rotation keeps the connection ID, so bindings survive. Rotating to a different region while domains
   are bound is refused with `409 MAILBOX.SES_CONNECTION_IN_USE`.

## 5. HTTP Contract

All routes need an owner or admin. Unsafe routes go through the existing CSRF, Origin, and body
limit middleware. Responses are `Cache-Control: private, no-store`. Without
`MAILBOX_SECRET_ENCRYPTION_KEY`, or without either domain mode (`MAILBOX_CUSTOM_DOMAINS_ENABLED` for
Cloudflare zones, `MAILBOX_SES_OWN_DNS_ENABLED` for own DNS verified through SES), every route returns
`404 MAILBOX.DOMAINS_DISABLED`. An SES-only instance therefore needs no Cloudflare.

| Operation | Method and path | Success |
|---|---|---|
| Read connection | `GET /v1/mail-ses-connection` | `200 { connection: SESConnection \| null }` |
| Connect or rotate | `PUT /v1/mail-ses-connection` | `200 { connection }` |
| Check connection | `POST /v1/mail-ses-connection/checks` | `200 { connection }` (refreshed snapshot) |
| Disconnect | `DELETE /v1/mail-ses-connection` | `204` |
| Bind a domain | `PUT /v1/mail-ses-connection/domains/:domain_id` | `200 mail domain` |
| Unbind a domain | `DELETE /v1/mail-ses-connection/domains/:domain_id` | `204` |

`SESConnection` is `{ id, region, access_key_id_masked, configuration_set, sending_enabled,
production_access, enforcement_status, max_24_hour_send, max_send_rate, verified_at, created_at,
updated_at }`. Every mail domain response gains `ses_connection_bound: boolean`.

Connect request: `{ access_key_id, secret_access_key, region, configuration_set? }`.

- `access_key_id` matches `^AKIA[A-Z0-9]{16}$` (long-term IAM user key). `secret_access_key` matches
  `^[A-Za-z0-9/+=]{40}$`. `region` is a commercial region (`^[a-z]{2}-[a-z]+-[0-9]+$`, not `cn-*` or
  `us-gov-*`). `configuration_set` is empty or 1–64 of `[A-Za-z0-9_-]`. Surrounding whitespace is
  trimmed. Any other value is `422 COMMON.VALIDATION_FAILED`. A body that is not an object is
  `400 COMMON.INVALID_INPUT`.
- Verification calls `GetAccount`. If a configuration set is given it also calls
  `GetConfigurationSet`. When rotating with bound domains, it also calls `GetEmailIdentity` for each
  bound domain, using the replacement credentials. Nothing is written until every call passes.
- Results: AWS `401`/`403` or a credential or signature error type returns
  `422 MAILBOX.SES_CREDENTIALS_REJECTED`. An unknown configuration set returns
  `422 MAILBOX.SES_CONFIGURATION_SET_NOT_FOUND`. A bound identity that is missing or not verified
  returns `422 MAILBOX.SES_IDENTITY_NOT_VERIFIED`. A timeout, `5xx`, throttling, or an unreadable answer
  returns `502 MAILBOX.SES_PROVIDER_FAILED`.
- An account with sending paused (`sending_enabled: false`) or in the sandbox
  (`production_access: false`) is still saved. The snapshot reports it, and the Web panel warns.

Check: uses the stored credentials. It returns the same errors as connect and stores the refreshed
snapshot on success. With no connection it returns `404 MAILBOX.SES_CONNECTION_NOT_FOUND`.

Disconnect: with no connection it returns `404 MAILBOX.SES_CONNECTION_NOT_FOUND`. With bound domains
it returns `409 MAILBOX.SES_CONNECTION_IN_USE`. Otherwise it deletes the row, which removes the ciphertexts.
Nothing in AWS is changed.

Bind: an unknown domain or a domain of another organization returns `404 MAILBOX.DOMAIN_NOT_FOUND`. No
connection returns `404 MAILBOX.SES_CONNECTION_NOT_FOUND`. Next, `GetEmailIdentity(<domain name>)` must
answer `VerifiedForSendingStatus: true`, otherwise the API returns `422 MAILBOX.SES_IDENTITY_NOT_VERIFIED`.
Credential and provider failures use the codes above. Binding an already bound domain checks it again
and returns `200`. Unbind is idempotent: it answers `204` even if the domain was not bound, and an
unknown domain returns `404 MAILBOX.DOMAIN_NOT_FOUND`.

Rate limit: connect, check, and bind each call AWS. Together they share 10 requests per organization
per minute. Over the limit the API returns `429 COMMON.RATE_LIMITED` with `Retry-After`. Reads,
disconnect, and unbind are not limited.

## 6. End-to-End Flow

### Connect or rotate

```text
PUT /v1/mail-ses-connection
  require manager, encryptor, custom domains   -> 404 DOMAINS_DISABLED
  bind + validate body                         -> 400 / 422
  take rate-limit unit (organization)          -> 429
  current := store.find(org)
  if current && bound domains && region changed -> 409 SES_CONNECTION_IN_USE
  account := probe(new creds).GetAccount        -> 422 / 502
  if configuration_set: probe.GetConfigurationSet -> 422 / 502
  for each bound domain: probe.GetEmailIdentity -> 422 / 502
  encrypt key id + secret
  upsert row (same id when rotating), snapshot, verified_at = now
  audit connect | rotate (region, configuration_set, masked key before/after)
  200 { connection }
```

### Send

The send uses `sendWithConnection(org, message)`:

1. Resolve the organization policy as today. A failed policy lookup still fails closed.
2. Look up the From domain. If it has `SESConnectionID`, then:
   - The domain's organization must equal the sending organization. If not, the send fails with
     `ErrMailDomainsDisabled`, as the Cloudflare override does.
   - Load the connection for that organization and ID, and decrypt it. A missing connection, an
     ID mismatch, or a decryption failure returns the transport error
     `{ code: "ses_connection.unavailable", permanent, responded }`. The provider is not called, the
     outbound log records the failure code, and transactional dispatch fails the message instead of
     retrying it forever.
   - Send once through `mailtransport.NewSES` with the connection's region, credentials,
     configuration set, and the instance request timeout. There is no failover and no round-robin turn.
     SES errors keep their sanitized `ses.*` codes and retry classification.
3. Otherwise, the Cloudflare-bound override, the outbound policy, failover, and rotation work exactly
   as before.

Decision: a bound domain ignores the organization's outbound provider policy. The policy is the
operator's choice between instance-owned providers. The bound domain's SPF, DKIM, and identity are
verified only in the organization's account, and falling back to platform credentials would send
the organization's mail under the operator's account. This follows the Cloudflare precedent: never
fall back to platform credentials. A domain bound to both a Cloudflare connection and an SES
connection sends through SES, the explicit sending choice. Cloudflare keeps DNS and receiving.

Transports are built per send from the database row. There is no cache, so rotation, unbinding, and
disconnect take effect on the next send in every API and worker process.

### Disconnect

The owner unbinds each domain (those domains return to the instance providers and the organization
policy) and then deletes the connection. The Web panel lists the bound domains and explains this
order. Decision: refuse rather than cascade. Silently moving a domain's mail to platform credentials
is the wrong default, and the `409` is the existing `DOMAIN_IN_USE` pattern.

## 7. Persistence and Migration

Migration `2027_01_08_090000_add_mail_ses_connections`, registered in the mailbox starter manifest
(`api/internal/modules/mailbox/provider.go`). It runs in a transaction:

```sql
CREATE TABLE mail_ses_connections (
  id uuid PRIMARY KEY,
  organization_id bigint NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  region varchar(32) NOT NULL,
  access_key_cipher text NOT NULL,
  access_key_last4 varchar(4) NOT NULL,
  secret_cipher text NOT NULL,
  configuration_set varchar(64) NOT NULL DEFAULT '',
  sending_enabled boolean NOT NULL DEFAULT false,
  production_access boolean NOT NULL DEFAULT false,
  enforcement_status varchar(32) NOT NULL DEFAULT '',
  max_24_hour_send double precision NOT NULL DEFAULT 0,
  max_send_rate double precision NOT NULL DEFAULT 0,
  verified_at timestamptz NOT NULL,
  created_by bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX idx_mail_ses_connections_organization ON mail_ses_connections (organization_id);
ALTER TABLE mail_domains ADD COLUMN ses_connection_id uuid REFERENCES mail_ses_connections(id);
CREATE INDEX idx_mail_domains_ses_connection ON mail_domains (ses_connection_id) WHERE ses_connection_id IS NOT NULL;
```

- Organization deletion cascades to the connection. The domain FK has no cascade, but domains are
  also deleted with their organization. Deleting a connection that domains still reference fails,
  which backs up invariant 3.
- Down drops the index, the column, and the table. Rolling back returns bound domains to instance
  routing and discards stored credentials.
- The golden schema snapshot is regenerated with `FASTBUILD_UPDATE_GOLDEN_SCHEMA=1`, and the starter
  catalog with `make starter-catalog`.
- Concurrency: connect upserts with `ON CONFLICT (organization_id)`, so two concurrent first
  connects leave one row (last verified write wins, and both callers saw valid credentials). Binding
  is a single `UPDATE … WHERE organization_id = ? AND id = ?` that sets the column to the
  organization's connection ID. Disconnect relies on the FK: a bind that races a delete either
  binds first (the delete then fails with the in-use error) or finds no connection.

## 8. Secrets, Security, Privacy, and Audit

- The access key ID and secret are encrypted with the mailbox `AESEncryptor`
  (`MAILBOX_SECRET_ENCRYPTION_KEY`). Without the key the feature is unavailable. Only the last four
  characters of the key ID are stored in plaintext, for the mask.
- The secret never leaves the API. The key ID is returned only masked. Request DTOs never appear in
  logs, and provider error bodies are reduced to sanitized type codes.
- Endpoints are fixed to `https://email.<region>.amazonaws.com`. There is no custom endpoint, which
  rules out SSRF through organization-supplied URLs. Response bodies are read with the existing size cap.
- Audit (`recordAudit`, resource `mail_ses_connections`): `connect`, `rotate`, `check`,
  `disconnect`, `bind_domain`, `unbind_domain`. Each records the target connection ID. Changes record
  region, configuration set, and masked key before and after. Domain actions record the domain name.
  Secrets and full key IDs are never audited.
- Web: the secret field is `type="password"` with `autocomplete="off"`. It is cleared after a
  successful save and never repopulated. The BFF caps the body at 2 KiB and forwards to the Go API only.

## 9. Browser Surface (Web)

The panel goes in the organization's domain settings (`ConnectedDomains`), next to the "own Cloudflare
account" panel, in a folded `<details>` that opens when a connection exists.

- Not connected: fields for key ID, secret, region (text input with an example), and optional
  configuration set, a hint about the required IAM permissions (`ses:GetAccount`,
  `ses:GetEmailIdentity`, `ses:GetConfigurationSet`, `ses:SendEmail`, `ses:SendRawEmail`), and
  Connect.
- Connected: the masked key, region, and configuration set; badges for sending enabled, production
  access, and enforcement status; daily quota and send rate; verified-at. It offers Check again,
  Replace credentials (the same form), a list of the organization's domains with bind and unbind
  toggles, and Disconnect with a confirmation. Disconnect is disabled while any domain is bound,
  and the panel explains why.
- Errors map from `error_code` to translated messages: rejected credentials, unknown configuration
  set, identity not verified, provider unavailable, rate limited, and in use.
- Domain cards show a "Sends through your Amazon SES account" badge when `ses_connection_bound` is true.

## 10. Observability and Operations

There are no new metrics or jobs. Sends through the connection are attributed as provider `ses` in the
existing outbound log and send-lane metrics. An unusable connection appears as failure code
`ses_connection.unavailable`. Operators see the organization's sends in the existing outbound logs.

## 11. Rollout and Rollback

1. Deploy the migration. It is additive: a new table and a nullable column.
2. Deploy the API and workers. Without bindings, behavior is unchanged.
3. Deploy the Web assets. The panel appears only where the API answers, and stays hidden on
   `404 MAILBOX.DOMAINS_DISABLED`.

Rollback: deploy the previous Web, then the previous API. The new column is ignored, and bound domains
return to instance routing immediately. Running the down migration also discards credentials. No
feature flag is added beyond the existing domain-mode (`MAILBOX_CUSTOM_DOMAINS_ENABLED` or
`MAILBOX_SES_OWN_DNS_ENABLED`) and encryption-key gates.

## 12. Test and Verification Strategy

- mailtransport: `httptest` server tests for the probe. They cover signed `GetAccount` parsing,
  `GetEmailIdentity` verified and unverified, a `404` identity, configuration set `404`, `403` mapped
  to credentials rejected, and `5xx` or timeout mapped to unavailable.
- mailbox service, with doubles for the store and probe: validation, masking, encryption at rest
  (stored ciphers decrypt to the input, and no plaintext appears in the row), rotation keeping the
  ID, the region change refused while bound, identity re-check on rotation, disconnect refused while
  bound, bind and unbind, cross-organization isolation, the rate limit, and audit content without
  secrets.
- Send path: a bound domain sends through the organization's SES with the expected credentials
  and region for every policy (`cloudflare`, `ses`, `cloudflare_then_ses`, `round_robin`). There is no
  instance fallback on a `5xx`, no rotation turn is taken, a missing connection fails closed without
  calling any provider, and another organization's domain is refused.
- PostgreSQL (`FASTBUILD_TEST_POSTGRES_DSN`): repository round trip, one row per organization,
  the FK refusing deletion while bound, the bind column surviving `UpdateDomain`, migration up and
  down, and the golden schema.
- Handlers: route catalog, masked response shape, and error mapping.
- Contract: `cd contracts && corepack pnpm check`, plus `check:routes` showing no new failures.
- Web Vitest: the connect form submits, the masked status renders, the check updates, bind and
  unbind call the right paths, disconnect is disabled while bound, and errors are translated.
  Also type-check and lint.

## 13. Decisions Recorded (defaults adopted without asking)

| # | Decision | Default chosen | Why |
|---|---|---|---|
| D1 | Connections per organization | Exactly one | Mirrors Cloudflare; keeps routing unambiguous |
| D2 | Credential type | Long-term `AKIA` keys only; no session token | Session tokens expire; nothing would refresh them |
| D3 | Verification on save | `GetAccount`, plus `GetConfigurationSet` when given, plus bound identities on rotation | Proves the key works, and that the replacement still sends for bound domains, before it is stored |
| D4 | Sandbox or paused account | Saved with a warning | Sandbox accounts still send to verified recipients; users test before production access |
| D5 | Binding precondition | Identity verified for sending in the organization's account | Otherwise every send would be rejected by SES |
| D6 | Policy interaction | Bound domain ignores the outbound policy; no failover or rotation | Never send organization mail through platform credentials |
| D7 | Cloudflare plus SES on one domain | SES sends; Cloudflare keeps DNS and receiving | An explicit sending choice wins |
| D8 | Disconnect with bound domains | `409 MAILBOX.SES_CONNECTION_IN_USE` | No silent fallback; same pattern as `DOMAIN_IN_USE` |
| D9 | Rotation | In place, same ID; region change refused while bound | Bindings survive key rotation |
| D10 | Provider attribution | `ses` | Existing enum; outbound log and Admin unchanged |
| D11 | Rate limit | 10 AWS-calling requests per organization per minute | Bounds the outbound calls an organization can trigger through Zmail |
| D12 | Endpoint | Fixed AWS regional endpoint | No SSRF surface |
| D13 | Feature gate | Encryption key plus either domain mode (Cloudflare zones or own DNS through SES) | No new configuration; an SES-only instance needs no Cloudflare |
| D14 | Event ingestion | Out of scope | The SNS verifier is bound to the instance topic |
| D15 | Binding route | `/v1/mail-ses-connection/domains/:domain_id` | Keeps every SES route in the mailbox module (the `maildomain` module owns `/v1/mail-domains`), mirroring `/v1/mail-cloudflare-connection/{id}/domains` |
