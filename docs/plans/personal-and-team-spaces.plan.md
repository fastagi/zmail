# Personal and team spaces

Status: in progress on `feat/personal-and-team-spaces`. Follows
[`BUSINESS_IMPLEMENTATION_PLAN_STANDARD.md`](../BUSINESS_IMPLEMENTATION_PLAN_STANDARD.md).

## Outcome

A person can tell at a glance whether they are in their own mail or in a team. Before this change a
Simple/Full toggle hid menu entries of one shared organization, so the two were not separate.

- Every account has one **Personal** space and belongs to any number of **teams**.
- The console's sidebar has one space switcher on top; the menu below holds only that space's pages.
- Account settings belong to the person and look the same from every space.

## Ownership

A space is an organization; `organizations.kind` is `personal` or `team`. The organization module
owns the rule. Mailboxes, permissions, and quotas keep their organization boundary unchanged.

| Rule | Where it holds |
|---|---|
| At most one active personal space per owner | Partial unique index `idx_organizations_personal_owner` |
| `PUT /v1/organizations/personal` is idempotent and never counts against the team limit | Organization service |
| No invitation, member, transfer, or deletion of a personal space (`409 ORGANIZATION.PERSONAL_SPACE`) | Organization service |
| Deleting the account closes the space | Account deletion cleaner |
| A list without a `personal` item (older API) still works | Web: the space is opened on demand and a refusal is ignored |

Contract: [`contracts/ORGANIZATIONS.md`](../../contracts/ORGANIZATIONS.md). The unified inbox gains the
`archive` view ([`contracts/mail/INBOX.md`](../../contracts/mail/INBOX.md)).

## Where the console acts

The address decides (`/console/organizations/:id`, then `?org=`), then this tab's last space, then
the "Start in" choice, then the last space used in any tab, then the first team. A team-only page
opened in the personal space goes to its inbox; `/console/accounts` opened in a team goes to the
personal space. Old addresses (`/console/settings?tab=…`, `/console/organizations…`,
`/console/usage`) redirect, because mail that was already sent links to them.

## Migration and rollback

`2027_01_11_090000_add_organization_kind` adds the column with the default `team` and marks the oldest
unshared, never-invited organization named "Personal" of each owner. Deploy the API before the Web.
Rolling the Web back is safe at any time; rolling the migration back turns personal spaces into
ordinary teams of one.

## Not included

Quiet hours, sharing a personal account with a team in one step, and separate notification rules per
space have no API yet and are left out of the pages.
