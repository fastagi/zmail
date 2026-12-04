# Outbound Mail Provider Rotation

## Scope and Acceptance

Add a per-organization `round_robin` outbound policy for Cloudflare Email Sending and Amazon SES. The first send starts with Cloudflare and successive sends alternate their first attempt. One eligible provider failure advances that send to the alternate channel. Existing provider policies, connected mailbox SMTP, system mail, and inbound delivery keep their current behavior.

The operator can save the policy in Admin and observe the provider that handled each send in the existing outbound log. The API applies the same policy to hosted mailbox sends and the existing mail workers. Both providers must be configured and allowed to send from the identity to participate. A send with one configured channel uses that channel once.

## Ownership, Access, and Contract

The organization module owns policy updates and their existing `set_outbound_provider` audit. The mailbox module owns provider selection and provider attribution. The mail transport package owns provider error classification and dispatch. Admin adds a translated option to the existing control and validates the new enum value. No customer Web flow changes.

`PUT /v1/operator/organizations/:id/outbound-provider` adds `round_robin` to the request and response enum in the operator contract and OpenAPI. The organization read responses use the same enum. The existing `operator:manage`, exact Origin, CSRF, audit, and 400/404/422 handling apply. Senders continue to use their existing tenant, mailbox, and API-key permissions. No public field exposes the rotation state.

## Flow and State

1. An operator saves the policy through the existing endpoint. The organization row remains the source of truth.
2. An authorized mailbox send or existing worker reaches the shared transport boundary. The mailbox module resolves the organization's Cloudflare transport, including any bound account, and its SES transport. Existing quota, suppression, and idempotency checks precede this step.
3. With both transports configured, one PostgreSQL update keyed by organization ID flips the next-provider flag and returns the provider for this attempt. This gives API and worker processes the same ordering across retries and deployments. Concurrent requests are ordered by the database update. The update commits before network calls, so a process exit can consume a turn without delivering a message.
4. The chosen channel receives one attempt. A definitive quota/rate-limit rejection, 5xx response, authentication rejection (`401`), or locally unconfigured transport can advance to the alternate channel once. The existing result and error handling retain the provider outcome. A content or recipient rejection, bounce, suppression, cancellation, or unknown delivery outcome stops the current dispatch. A later retry takes a fresh turn through the existing retry rules and idempotency boundary.

## Persistence and Rollout

Add `organizations.outbound_provider_next_ses boolean NOT NULL DEFAULT false` and extend the existing policy check constraint. The primary key is sufficient. The flag tracks whether the next new attempt starts with SES. Updating the flag leaves `updated_at` and the operator audit unchanged. Rollback maps `round_robin` to the previous default before restoring the old check and removing the flag. Existing records receive `false` and keep their current policy. No new jobs, secrets, event types, seed records, or metrics are required.

## Verification

Regenerate the OpenAPI clients and PostgreSQL schema snapshot. Test API validation and persistence of the new policy, per-organization rotation under concurrent requests, both failover directions, stopping on an unknown outcome, one configured channel, and continued operation of the previous policies. Verify the Admin control submits and reads the new enum. Check the staged rollout order of migration, API and workers, then Admin assets. Use transport doubles for send tests.
