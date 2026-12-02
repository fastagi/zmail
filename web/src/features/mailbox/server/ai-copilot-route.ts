import 'server-only';

import { NextResponse } from 'next/server';

import {
  MAIL_AI_CHAT_HISTORY_MAX,
  MAIL_AI_CHAT_MESSAGE_MAX,
  MAIL_AI_CHAT_ROLES,
  MAIL_BOT_FILTER_MODES,
  MAIL_BOT_TEST_KINDS,
  type MailAiChatConfirmAction,
  type MailAiChatHistoryMessage,
  type MailAiChatInput,
  type MailBotSettingsInput,
  type MailBotTestKind,
} from '@/features/mailbox/ai-copilot-schemas';
import { mockAiCopilotStore } from '@/features/mailbox/server/mock-ai-copilot-store';
import { ApiErrorCode } from '@/http/codes';
import { forwardAuthenticatedGoApi } from '@/server/api-adapter/authenticated-route';
import {
  boundedString,
  failure,
  isOneOf,
  jsonObject,
  maxMailboxBodyBytes,
  maxOrganizeBodyBytes,
  optionalJsonObject,
  positiveId,
  positiveInteger,
  resolveMailboxMutationRoute,
  resolveMailboxReadRoute,
  success,
  validationFailed,
  viewerOf,
} from './route-shared';

const AI_UPSTREAM_TIMEOUT_MS = 30_000;
const maxChatBodyBytes = 64 * 1_024;
const hhmmPattern = /^([01]\d|2[0-3]):[0-5]\d$/u;

export async function getMailBriefingRoute(request: Request): Promise<NextResponse> {
  const target = await resolveMailboxReadRoute(request);
  if (!target.available) return target.response;

  const url = new URL(request.url);
  const windowHours = Math.min(168, positiveInteger(url.searchParams.get('window_hours'), 24));

  if (target.backend === 'go-api') {
    const searchParams = new URLSearchParams({ window_hours: String(windowHours) });
    return forwardAuthenticatedGoApi(request, {
      method: 'GET',
      path: 'mail-briefing',
      accessToken: target.accessToken,
      organizationId: String(target.organizationId),
      searchParams,
      timeoutMs: AI_UPSTREAM_TIMEOUT_MS,
    });
  }

  return success(mockAiCopilotStore.briefing(target.organizationId, viewerOf(target), windowHours));
}

export async function getMailBotSettingsRoute(request: Request): Promise<NextResponse> {
  const target = await resolveMailboxReadRoute(request);
  if (!target.available) return target.response;

  if (target.backend === 'go-api') {
    return forwardAuthenticatedGoApi(request, {
      method: 'GET',
      path: 'mail-bot-settings',
      accessToken: target.accessToken,
      organizationId: String(target.organizationId),
    });
  }

  return success(mockAiCopilotStore.getBotSettings(target.organizationId, viewerOf(target)));
}

export async function updateMailBotSettingsRoute(request: Request): Promise<NextResponse> {
  const target = await resolveMailboxMutationRoute(request);
  if (!target.available) return target.response;

  const body = await jsonObject(request, maxMailboxBodyBytes);
  if (!body.ok) return body.response;

  const {
    enabled,
    feishu_webhook_url: feishuWebhookUrl,
    feishu_secret: feishuSecret,
    clear_feishu_webhook: clearFeishuWebhook,
    whatsapp_webhook_url: whatsappWebhookUrl,
    clear_whatsapp_webhook: clearWhatsappWebhook,
    filter_mode: filterMode,
    dnd_enabled: dndEnabled,
    dnd_start: dndStart,
    dnd_end: dndEnd,
    timezone,
    morning_brief_time: morningBriefTime,
    evening_brief_time: eveningBriefTime,
  } = body.value;

  const errors: Record<string, string[]> = {};
  if (typeof enabled !== 'boolean') errors.enabled = ['The enabled field is required'];
  if (feishuWebhookUrl !== undefined && !boundedString(feishuWebhookUrl, 1_024)) {
    errors.feishu_webhook_url = ['Webhook URL is too long'];
  }
  if (feishuSecret !== undefined && !boundedString(feishuSecret, 512)) {
    errors.feishu_secret = ['Secret is too long'];
  }
  if (clearFeishuWebhook !== undefined && typeof clearFeishuWebhook !== 'boolean') {
    errors.clear_feishu_webhook = ['Invalid clear flag'];
  }
  if (whatsappWebhookUrl !== undefined && !boundedString(whatsappWebhookUrl, 1_024)) {
    errors.whatsapp_webhook_url = ['WhatsApp webhook URL is invalid'];
  }
  if (clearWhatsappWebhook !== undefined && typeof clearWhatsappWebhook !== 'boolean') {
    errors.clear_whatsapp_webhook = ['Invalid clear flag'];
  }
  if (typeof filterMode !== 'string' || !isOneOf(MAIL_BOT_FILTER_MODES, filterMode)) {
    errors.filter_mode = ['Filter mode must be important_only, all, or vip_only'];
  }
  if (typeof dndEnabled !== 'boolean') errors.dnd_enabled = ['The dnd_enabled field is required'];
  if (typeof dndStart !== 'string' || !hhmmPattern.test(dndStart)) {
    errors.dnd_start = ['Start time must be HH:MM'];
  }
  if (typeof dndEnd !== 'string' || !hhmmPattern.test(dndEnd)) {
    errors.dnd_end = ['End time must be HH:MM'];
  }
  if (!boundedString(timezone, 64) || timezone.trim() === '') {
    errors.timezone = ['Timezone is required'];
  }
  if (typeof morningBriefTime !== 'string' || !hhmmPattern.test(morningBriefTime)) {
    errors.morning_brief_time = ['Morning brief time must be HH:MM'];
  }
  if (typeof eveningBriefTime !== 'string' || !hhmmPattern.test(eveningBriefTime)) {
    errors.evening_brief_time = ['Evening brief time must be HH:MM'];
  }
  if (Object.keys(errors).length > 0) return validationFailed(errors);

  const input: MailBotSettingsInput = {
    enabled: enabled as boolean,
    ...(typeof feishuWebhookUrl === 'string' && feishuWebhookUrl.trim() !== ''
      ? { feishu_webhook_url: feishuWebhookUrl.trim() }
      : {}),
    ...(typeof feishuSecret === 'string' && feishuSecret.trim() !== ''
      ? { feishu_secret: feishuSecret.trim() }
      : {}),
    ...(typeof clearFeishuWebhook === 'boolean'
      ? { clear_feishu_webhook: clearFeishuWebhook }
      : {}),
    ...(typeof whatsappWebhookUrl === 'string' && whatsappWebhookUrl.trim() !== ''
      ? { whatsapp_webhook_url: whatsappWebhookUrl.trim() }
      : {}),
    ...(typeof clearWhatsappWebhook === 'boolean'
      ? { clear_whatsapp_webhook: clearWhatsappWebhook }
      : {}),
    filter_mode: filterMode as MailBotSettingsInput['filter_mode'],
    dnd_enabled: dndEnabled as boolean,
    dnd_start: dndStart as string,
    dnd_end: dndEnd as string,
    timezone: (timezone as string).trim(),
    morning_brief_time: morningBriefTime as string,
    evening_brief_time: eveningBriefTime as string,
  };

  if (target.backend === 'go-api') {
    const upstreamBody: Record<string, unknown> = {
      ...input,
      ...(input.clear_whatsapp_webhook ? { whatsapp_webhook_url: '' } : {}),
    };
    delete upstreamBody.clear_whatsapp_webhook;
    return forwardAuthenticatedGoApi(request, {
      method: 'PUT',
      path: 'mail-bot-settings',
      accessToken: target.accessToken,
      organizationId: String(target.organizationId),
      body: upstreamBody,
      fieldMap: {
        enabled: 'enabled',
        feishu_webhook_url: 'feishu_webhook_url',
        feishu_secret: 'feishu_secret',
        clear_feishu_webhook: 'clear_feishu_webhook',
        whatsapp_webhook_url: 'whatsapp_webhook_url',
        filter_mode: 'filter_mode',
        dnd_enabled: 'dnd_enabled',
        dnd_start: 'dnd_start',
        dnd_end: 'dnd_end',
        timezone: 'timezone',
        morning_brief_time: 'morning_brief_time',
        evening_brief_time: 'evening_brief_time',
      },
    });
  }

  return success(mockAiCopilotStore.saveBotSettings(target.organizationId, viewerOf(target), input));
}

export async function testMailBotSettingsRoute(request: Request): Promise<NextResponse> {
  const target = await resolveMailboxMutationRoute(request);
  if (!target.available) return target.response;

  const parsed = await optionalJsonObject(request, maxOrganizeBodyBytes);
  if (!parsed.ok) return parsed.response;

  let kind: MailBotTestKind = 'test';
  if (parsed.value !== null && parsed.value.kind !== undefined) {
    if (typeof parsed.value.kind !== 'string' || !isOneOf(MAIL_BOT_TEST_KINDS, parsed.value.kind)) {
      return validationFailed({ kind: ['Kind must be test or briefing'] });
    }
    kind = parsed.value.kind;
  }

  if (target.backend === 'go-api') {
    return forwardAuthenticatedGoApi(request, {
      method: 'POST',
      path: 'mail-bot-settings/test',
      accessToken: target.accessToken,
      organizationId: String(target.organizationId),
      body: { kind },
      timeoutMs: AI_UPSTREAM_TIMEOUT_MS,
    });
  }

  const result = mockAiCopilotStore.testBotSettings(target.organizationId, viewerOf(target), kind);
  if (!result.ok) {
    return failure(
      422,
      ApiErrorCode.COMMON_VALIDATION_FAILED,
      'Configure a Feishu or webhook URL before sending a test card'
    );
  }
  return success({ delivered: true, kind: result.kind, sent_at: result.sent_at });
}

export async function postMailAiChatRoute(request: Request): Promise<NextResponse> {
  const target = await resolveMailboxMutationRoute(request);
  if (!target.available) return target.response;

  const body = await jsonObject(request, maxChatBodyBytes);
  if (!body.ok) return body.response;

  const {
    message,
    history,
    mailbox_id: mailboxId,
    confirm_action: confirmAction,
  } = body.value;

  const errors: Record<string, string[]> = {};
  if (
    !boundedString(message, MAIL_AI_CHAT_MESSAGE_MAX) ||
    (message.trim() === '' && !confirmAction)
  ) {
    errors.message = ['A prompt message is required'];
  }
  if (!Array.isArray(history) || history.length > MAIL_AI_CHAT_HISTORY_MAX) {
    errors.history = ['Invalid conversation history'];
  } else if (
    !history.every(
      turn =>
        typeof turn === 'object' &&
        turn !== null &&
        typeof (turn as Record<string, unknown>).role === 'string' &&
        isOneOf(MAIL_AI_CHAT_ROLES, (turn as Record<string, unknown>).role as string) &&
        boundedString((turn as Record<string, unknown>).content, MAIL_AI_CHAT_MESSAGE_MAX * 2)
    )
  ) {
    errors.history = ['Malformed conversation history item'];
  }
  if (mailboxId !== undefined && mailboxId !== null && !positiveId(mailboxId)) {
    errors.mailbox_id = ['Invalid mailbox_id'];
  }

  let parsedConfirm: MailAiChatConfirmAction | null | undefined;
  if (confirmAction !== undefined && confirmAction !== null) {
    if (
      typeof confirmAction !== 'object' ||
      Array.isArray(confirmAction) ||
      (confirmAction as Record<string, unknown>).type !== 'archive_messages' ||
      !Array.isArray((confirmAction as Record<string, unknown>).items) ||
      !(confirmAction as { items: unknown[] }).items.every(
        item =>
          typeof item === 'object' &&
          item !== null &&
          positiveId((item as Record<string, unknown>).mailbox_id) &&
          positiveId((item as Record<string, unknown>).message_id)
      )
    ) {
      errors.confirm_action = ['Invalid confirm_action payload'];
    } else {
      parsedConfirm = confirmAction as MailAiChatConfirmAction;
    }
  }
  if (Object.keys(errors).length > 0) return validationFailed(errors);

  const input: MailAiChatInput = {
    message: (message as string).trim(),
    history: history as MailAiChatHistoryMessage[],
    ...(mailboxId !== undefined ? { mailbox_id: mailboxId as number | null } : {}),
    ...(parsedConfirm !== undefined ? { confirm_action: parsedConfirm } : {}),
  };

  if (target.backend === 'go-api') {
    return forwardAuthenticatedGoApi(request, {
      method: 'POST',
      path: 'mail-ai-chat',
      accessToken: target.accessToken,
      organizationId: String(target.organizationId),
      body: input,
      timeoutMs: AI_UPSTREAM_TIMEOUT_MS,
    });
  }

  return success(mockAiCopilotStore.chat(target.organizationId, viewerOf(target), input));
}
