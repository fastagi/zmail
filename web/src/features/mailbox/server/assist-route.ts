import 'server-only';

import { NextResponse } from 'next/server';
import {
  MAIL_ASSIST_LANGUAGES,
  MAIL_REWRITE_ACTIONS,
  MAIL_REWRITE_INSTRUCTIONS_MAX,
  MAIL_REWRITE_TEXT_MAX,
  type MailAssistLanguage,
  type MailRewriteInput,
} from '@/features/mailbox/assist-schemas';
import { mockAssistStore } from '@/features/mailbox/server/mock-assist-store';
import { mockMailboxStore } from '@/features/mailbox/server/mock-mailbox-store';
import { mockTriageStore } from '@/features/mailbox/server/mock-triage-store';
import { ApiErrorCode } from '@/http/codes';
import { forwardAuthenticatedGoApi } from '@/server/api-adapter/authenticated-route';
import {
  accessForbidden,
  failure,
  isOneOf,
  jsonObject,
  mailboxNotFound,
  missing,
  parseMessageIds,
  parseRouteId,
  resolveMailboxMutationRoute,
  success,
  validationFailed,
  viewerOf,
} from './route-shared';

type AvailableMailboxTarget = Extract<
  Awaited<ReturnType<typeof resolveMailboxMutationRoute>>,
  { available: true }
>;

/** Bodies of reading and writing help are at most 64 KiB, as the API reads them. */
const maxAssistBodyBytes = 64 * 1024;

function assistUnavailable(): NextResponse {
  return failure(409, ApiErrorCode.MAILBOX_TRIAGE_UNAVAILABLE, 'AI triage is off');
}

function languageOf(
  value: unknown,
  errors: Record<string, string[]>,
  required: boolean
): MailAssistLanguage | undefined {
  if (value === undefined || value === '') {
    if (required) errors.language = ['The language field is required'];
    return undefined;
  }
  if (typeof value !== 'string' || !isOneOf(MAIL_ASSIST_LANGUAGES, value)) {
    errors.language = ['Unsupported language'];
    return undefined;
  }
  return value;
}

async function messageAssist(
  request: Request,
  target: AvailableMailboxTarget,
  rawMailboxId: string,
  rawMessageId: string,
  kind: 'summaries' | 'translations'
): Promise<NextResponse> {
  const ids = parseMessageIds(rawMailboxId, rawMessageId);
  if (!ids.ok) return ids.response;
  const body = await jsonObject(request, maxAssistBodyBytes);
  if (!body.ok) return body.response;
  const errors: Record<string, string[]> = {};
  const language = languageOf(body.value.language, errors, true);
  if (!language) return validationFailed(errors);

  if (target.backend === 'go-api') {
    return forwardAuthenticatedGoApi(request, {
      method: 'POST',
      path: `mailboxes/${ids.value.mailboxId}/messages/${ids.value.messageId}/${kind}`,
      accessToken: target.accessToken,
      organizationId: String(target.organizationId),
      body: { language },
      fieldMap: { language: 'language' },
    });
  }
  const viewer = viewerOf(target);
  if (!mockTriageStore.enabled(target.organizationId)) return assistUnavailable();
  const found = mockMailboxStore.getMessage(
    target.organizationId,
    ids.value.mailboxId,
    ids.value.messageId,
    viewer
  );
  if (!found.ok) return missing(found.error);
  if (kind === 'translations') {
    return success(mockAssistStore.translation(found.message, language));
  }
  const mailbox = mockMailboxStore
    .list(target.organizationId, viewer)
    .find(item => item.id === ids.value.mailboxId);
  const withReplies =
    Boolean(mailbox?.access.send) &&
    mockTriageStore.draftEnabled(target.organizationId) &&
    found.message.direction === 'inbound';
  return success(mockAssistStore.summary(found.message, withReplies));
}

// Both are POSTs that read: the BFF treats them as mutations so they carry the same-origin check.

/** Summarizes a message's thread; needs `view`. Quick replies need `send` and drafts. */
export async function createMailSummaryRoute(
  request: Request,
  rawMailboxId: string,
  rawMessageId: string
): Promise<NextResponse> {
  const target = await resolveMailboxMutationRoute(request);
  if (!target.available) return target.response;
  return messageAssist(request, target, rawMailboxId, rawMessageId, 'summaries');
}

/** Translates one message; needs `view`. */
export async function createMailTranslationRoute(
  request: Request,
  rawMailboxId: string,
  rawMessageId: string
): Promise<NextResponse> {
  const target = await resolveMailboxMutationRoute(request);
  if (!target.available) return target.response;
  return messageAssist(request, target, rawMailboxId, rawMessageId, 'translations');
}

/** Rewrites text being written from a mailbox; needs `send` and the organization's drafts. */
export async function createMailTextRewriteRoute(
  request: Request,
  rawMailboxId: string
): Promise<NextResponse> {
  const target = await resolveMailboxMutationRoute(request);
  if (!target.available) return target.response;
  const mailboxId = parseRouteId(rawMailboxId);
  if (!mailboxId.ok) return mailboxId.response;
  const body = await jsonObject(request, maxAssistBodyBytes);
  if (!body.ok) return body.response;

  const { text, action, instructions } = body.value;
  const errors: Record<string, string[]> = {};
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) errors.text = ['The text field is required'];
  else if (trimmed.length > MAIL_REWRITE_TEXT_MAX) {
    errors.text = [`Text must be at most ${MAIL_REWRITE_TEXT_MAX} characters`];
  }
  const validAction =
    typeof action === 'string' && isOneOf(MAIL_REWRITE_ACTIONS, action) ? action : undefined;
  if (!validAction) errors.action = ['Unsupported rewrite action'];
  const language = languageOf(body.value.language, errors, validAction === 'translate');
  const note = typeof instructions === 'string' ? instructions.trim() : '';
  if (instructions !== undefined && typeof instructions !== 'string') {
    errors.instructions = ['Instructions must be text'];
  } else if (note.length > MAIL_REWRITE_INSTRUCTIONS_MAX) {
    errors.instructions = [
      `Instructions must be at most ${MAIL_REWRITE_INSTRUCTIONS_MAX} characters`,
    ];
  } else if (validAction === 'custom' && !note) {
    errors.instructions = ['Instructions are required with custom'];
  }
  if (Object.keys(errors).length > 0 || !validAction) return validationFailed(errors);
  const input: MailRewriteInput = {
    text: trimmed,
    action: validAction,
    ...(language ? { language } : {}),
    ...(note ? { instructions: note } : {}),
  };

  if (target.backend === 'go-api') {
    return forwardAuthenticatedGoApi(request, {
      method: 'POST',
      path: `mailboxes/${mailboxId.value}/text-rewrites`,
      accessToken: target.accessToken,
      organizationId: String(target.organizationId),
      body: input,
      fieldMap: {
        text: 'text',
        action: 'action',
        language: 'language',
        instructions: 'instructions',
      },
    });
  }
  const viewer = viewerOf(target);
  if (!mockTriageStore.draftEnabled(target.organizationId)) return assistUnavailable();
  const mailbox = mockMailboxStore
    .list(target.organizationId, viewer)
    .find(item => item.id === mailboxId.value);
  if (!mailbox) return mailboxNotFound();
  if (!mailbox.access.send) return accessForbidden();
  return success({ text: mockAssistStore.rewrite(input) });
}
