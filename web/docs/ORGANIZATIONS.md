# Organization Web Feature

The optional Web `organization` feature is the browser workflow for the API `organization` starter.
It consumes the contract in [`../../contracts/ORGANIZATIONS.md`](../../contracts/ORGANIZATIONS.md);
it does not redefine tenant ownership or authorization in React.

## Activation

Activate both deployable halves explicitly:

```dotenv
# API
OPTIONAL_STARTERS=organization

# Web
NEXT_PUBLIC_OPTIONAL_FEATURES=organization
```

For the production same-origin adapter, also configure:

```dotenv
NEXT_PUBLIC_API_URL=/api
API_ADAPTER_ENABLED=true
API_UPSTREAM_URL=http://api:8025/v1
API_UPSTREAM_TIMEOUT_MS=5000
API_UPSTREAM_MAX_RESPONSE_BYTES=1048576
API_CLIENT_IP_HEADER=x-real-ip
```

The Web feature and API starter are independently deployable settings. Release configuration must
enable or disable them together. A disabled Web feature returns `404` for its console pages and
`503 COMMON.SERVICE_UNAVAILABLE` from its dormant browser Route Handlers; it performs no list query
from the console shell.

## Delivered Workflow

- `/console/account/spaces` lists the personal space and teams, creates, joins, and leaves teams;
  `/console/organizations` redirects there.
- Members and invitations are at `/console/admin/members`, the team's name, settings, and ownership
  at `/console/admin/settings`. `/console/organizations/:id` redirects there, so older links work.
- The selected organization URL carries `?org=`. Without it the console uses this tab's last space,
  then the person's "Open Zmail in" choice, then the last space used in any tab, all kept in browser
  storage as an ID only and checked against the caller's list. A personal space (`kind: personal`)
  is opened on first use through `PUT /v1/organizations/personal`.
- Owners and administrators can rename. Members receive a read-only profile; the Go API remains the
  authorization boundary for every write.
- Every member can view the PII-minimized member directory. Owners can change `admin`/`member`
  roles and transfer ownership; owners and administrators can remove roles permitted by the API,
  while non-owners can leave through their own member resource.
- Owners and administrators can create, list, resend, and revoke invitations. Authenticated users
  accept a token through a password input and same-origin POST body; the token is never put in
  browser storage, the query cache, or rendered history.
- When a create or resend response carries the one-time `invitation_url`, the confirmation dialog
  offers **Copy invitation link** to the manager who made that call. The link stays in component
  state only; the create and resend mutations use `gcTime: 0` and are reset when the dialog
  closes, so the link does not stay in the mutation cache either. If the Clipboard API is missing
  or refuses, an alert says so and the link appears in a focused, selected, read-only field to copy
  by hand. A missing or unusable link only removes the copy action. Pending rows explain that a
  resend replaces the link (shown once where links can be copied), or, where no email was sent, that
  revoking and inviting again always issues a new one.
- Successful payloads are validated before entering TanStack Query. Paginated organization,
  member, and invitation lists preserve `meta` and `links` through the explicit `getEnvelope()`
  HTTP mode. Strict member and invitation objects reject accidental PII or token fields.

## Adapter Boundary

`src/server/api-adapter/` owns the shared server-only transport. It accepts only checked-in fixed
relative paths, supplies the bearer token from the HttpOnly API cookie, validates one trusted client
IP, applies a timeout, bounds upstream response bytes, and forwards only reviewed response headers.
Browser cookies, browser authorization, arbitrary paths, `Set-Cookie`, and arbitrary request headers
never cross the boundary.

`src/app/api/organizations/**`, `src/app/api/organization-context/`, and
`src/app/api/organization-invitations/accept/` are explicit allowlist Route Handlers. Unsafe
operations reject cross-origin requests before authentication or bounded JSON reads. The adapter
preserves stable status, `error_code`, field ownership, `request_id`, rate-limit headers, and
`Vary`, but does not render upstream copy. Every organization Route Handler also applies
`Cache-Control: private, no-store` and merges `Vary: Cookie`; context responses retain
`Organization-Id` as an additional cache dimension.

## Development Mock

Outside production, or with an explicit demo deployment, the same routes use an in-memory mock
store after verifying the mock session. It starts with one `FastBuild Demo` organization and seeded
owner, administrator, and member roles. It implements organization, context, member, ownership,
invitation, and acceptance transitions with the production role matrix. It is development state
only and resets with the Web process.

The mock and production route shapes are tested together. Invitation token generation is injectable
only at the store test seam. Like the API, the mock returns a new invitation's link once in the
create response, built from the request origin as the console origin, and never lists or logs it;
like the API without a mailer, its resend keeps the token and returns no link.

## Downstream Replacement

- Keep the feature when the downstream product uses FastBuild organizations as its tenant/account owner.
- Replace only `src/server/api-adapter/` and the fixed Route Handlers when another backend owns the
  same browser contract.
- Delete the route group, feature folder, i18n module, and `organization` feature selection together
  when the product is single-user or uses another tenant concept.
- Do not rename organization to workspace unless the downstream domain deliberately introduces a
  distinct workspace concept and changes its contracts, routes, persistence, and authorization.

## Deliberate Deferrals

Organization deletion, durable invitation delivery retries, and arbitrary product resource routes
remain deferred by the API contract. Generalized access roles and exact grants are now available
through the separate optional [`permission`](PERMISSIONS.md) feature; the organization feature still
does not pretend that its three lifecycle roles are a general RBAC system.
