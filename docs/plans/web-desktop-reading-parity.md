# Web and desktop reading parity: owner decision needed

Status: waiting for an owner decision. Nothing in `web/` has been changed.
Date: 2026-12-09, against `origin/main` 014ccf06 (#281 merged the reading PRs #262–#271, #275).

## Goal

Keep the Zmail Web console and the Electron desktop client in step on the reading
experience without merging their shells:

1. one set of reading detectors (verification code, due date and amount, unsubscribe
   link, long-thread fold rule) with one set of tests;
2. one set of design tokens (brand colour, radius, type, row-selected, unread accent);
3. desktop renders the same reading features with its own components.

## The conflict

The brief asked for Web to import `packages/mail-core` and a token CSS file from
`packages/mail-ui`. The repository's authority documents forbid that today:

- `CONTEXT.md`: "Source code is not shared across the API, Web application, or Admin
  Console" and "Shared behavior comes from contracts and tests, not source imports."
  `CONTEXT.md` wins on ownership.
- `docs/ARCHITECTURE.md`: "All integration uses HTTP contracts, not shared source" and
  "prefer small, explicit changes on each side over a shared source package."
- `AGENTS.md`: deployables "share HTTP contracts, never source code."

The build also assumes it:

- `web/pnpm-workspace.yaml` is a one-package workspace (`packages: [.]`) with its own
  lockfile; `packages/*` is outside it.
- `web/Dockerfile` copies only `web/`, and `deploy/self-host/compose.yaml` builds Web
  with `context: ../../web`. A Web import from `packages/` fails the image build.

Against that, `docs/plans/monorepo-and-mailbox-refactor.zh-CN.md` (task T2.3, open)
plans for `packages/mail-ui` and `packages/mail-core` to be shared by Web and desktop,
and `packages/mail-ui/package.json` already describes itself as "for Zmail Web and
Electron". The plan and the authority documents disagree; only the owner can settle it.

Desktop is not one of the three units the rule names, and it already imports
`packages/mail-ui` through a Vite alias, so the desktop side is not in question.

## Options

### A. Keep the rule: share tests, not source (recommended for the release)

- Detectors move into `packages/mail-core` with their tests; desktop uses them and
  retires its own `apps/desktop/src/main/otp-extractor.ts` matcher after the stricter
  rules of both are merged.
- Web keeps its own copies under `web/src/features/mailbox/utils/`, but both sides run
  the same golden test vectors from one fixture file (for example
  `contracts/fixtures/mail-reading/*.json`: input text, expected code / facts / link /
  fold range). A rule change that is made on one side and not the other fails a test.
- Tokens: one canonical `packages/mail-ui/src/tokens.css`. Desktop imports it. Web keeps
  `web/src/themes/*.css`, and a parity check (script under `scripts/`, run in CI)
  fails when the shared token names in the two files hold different values.
- Web's lazy-chunk budget is untouched: it keeps importing only its cheap hint regex.
- Cost: detector logic exists twice; drift is caught by tests, not prevented.
- No change to Docker, workspaces, lockfiles or architecture documents.

### B. Amend the rule: Web may import `packages/mail-core` and `packages/mail-ui` tokens

- Needs an ADR, and edits to `CONTEXT.md`, `docs/ARCHITECTURE.md` and `AGENTS.md` that
  name exactly what Web may import (pure, platform-free modules; never Admin or API).
- Web build: Docker context moves to the repo root (or a pre-build copy step), Web's
  pnpm workspace and lockfile take in the packages, Next.js `transpilePackages`,
  and CI path filters for Web start watching `packages/`.
- Matches the monorepo plan; one implementation of each detector.
- Cost: touches the Web image build and self-host compose shortly before an open-source
  release, and weakens "independently deployable" for Web.

## What happens after the decision

Three PRs either way, each with tests, type-check, lint and build on every changed
side, and `/console/mailboxes` kept under 1,150,000 bytes:

1. shared detectors (`packages/mail-core`), desktop switched over; Web either mirrors
   them with shared vectors (A) or imports them (B);
2. shared tokens (`packages/mail-ui/src/tokens.css`), desktop `styles.css` switched to
   the variables; Web either parity-checked (A) or importing (B);
3. desktop reading features: code card, key-fact chips, attachment chips, unsubscribe
   line, folded thread.

Steps 1–3 on the desktop and `packages/` side are the same under A and B, so they can
start before the decision; only the Web half waits.
