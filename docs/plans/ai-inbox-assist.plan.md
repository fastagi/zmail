# AI Inbox Assist: Implementation Plan

Design: the "AI assistant" rows of the Zmail design canvas (Today, reading pane summary, draft composer,
translation, Ask, states, phone). Builds on [ai-triage.plan.md](ai-triage.plan.md): the triage
model, switches, quota, masking, reply drafts, briefing, and mail chat already exist.

## 1. Summary

Add three stateless AI calls that help a person read and write mail — a thread summary with asks
and quick replies, a message translation, and a rewrite of text being written — and surface them,
with the existing triage, drafts, and Ask, in the Web inbox in the order Today → summary → draft →
translate. No new tables, no new switches, no stored AI output.

## 2. Actors

- Organization member with `view` on a mailbox: reads summaries and translations.
- Member with `send`: also gets quick replies and rewrites.
- Owner/admin: turns AI triage and drafts on (existing `mail-triage-setting`).

## 3. Workflows

1. Today: the inbox `view=today` with triage tabs (existing API) becomes the default AI landing.
2. Read: opening a message asks for a summary in the reader's UI language; asks and quick replies
   show under it; a quick reply opens the composer with that text.
3. Draft: the existing reply draft (tone + instructions) plus rewrite of selected or whole text.
4. Translate: a foreign-language message can be shown translated (translation / side by side /
   original); the composer can translate the reader's text before sending.

## 4. Modules And Ownership

The `mailbox` starter owns every rule (`assist_service.go`, `triage/assist.go`). The top-level
`triage` HTTP module serves the routes through `domain.MailAssistPort`. `contracts/` joins API to
`web/`; Admin only regenerates types.

## 5. Domain

`MailSummary` (points, asks with optional due date, quick replies, source language),
`MailTranslation` (source language, subject, body), `MailRewriteInput` (text, action, language,
instructions). Languages: `zh-Hans zh-Hant en ja ko fr de es`. Rewrite actions: `shorter formal
friendly fix translate custom`.

## 6. Persistence

None. Output is never stored; the only write is the existing daily AI quota reservation.

## 7. State Machines

None.

## 8. HTTP Contract

See [TRIAGE_AND_AGENTS.md § Reading And Writing Help](../../contracts/mail/TRIAGE_AND_AGENTS.md)
and `openapi.yaml` (`createMailMessageSummary`, `createMailMessageTranslation`,
`createMailTextRewrite`). Additive only.

## 9. Authorization

| Call | Mailbox access | Organization switches |
|---|---|---|
| summaries | `view` (quick replies need `send`) | triage on (quick replies also need drafts) |
| translations | `view` | triage on |
| text-rewrites | `send` | triage and drafts on |

An outsider gets `404`, a view-only member asking for a rewrite `403`.

## 10. Data Flow

Browser → Next.js BFF route → Go API → masked input in `<mail_data>` → model → validated, capped,
re-masked output → browser. Mock mode answers from a local store.

## 11. Async

None; calls are synchronous with the existing `triage.CallTimeout`.

## 12. Browser Surfaces

Web inbox only: Today tabs, a summary card in the reading pane, rewrite and translate actions in the
reply composer, a translate toggle on messages. en-US and zh-Hans strings stay aligned.

## 13. Security And Privacy

The model sees masked mail only, placed as untrusted data; output is masked again and length capped;
nothing is logged but ids, counts, action, and language. Calls share the organization's daily cap
and have their own per-minute limits (30 per user, 180 per organization).

## 14. Observability

`mail_assist.summarized|translated|rewritten` info logs and `mail_assist.*_failed` warnings carry
only ids, counts, action, and language.

## 15. Tests

- API: service tests on PostgreSQL for permissions, switches, masking, validation, quota, model
  failure, and the fake model; handler tests for shapes, body limits, and error mapping.
- Contract: `pnpm check`, `check:routes`.
- Web: Vitest for BFF routes and UI, type check, lint; browser check in mock mode.

## 16. Delivery

One branch `feat/ai-inbox-assist`, API slice first, then the Web slices. Production stays AI-off
until an owner configures a provider key; enabling it is a separate, explicit step.
