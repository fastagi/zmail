import {
  mailAiChatResponseSchema,
  mailBotSettingsSchema,
  mailBriefingSchema,
  type MailAiChatInput,
  type MailAiChatResponse,
  type MailBotSettings,
  type MailBotSettingsInput,
  type MailBotTestKind,
  type MailBriefing,
} from '@/features/mailbox/ai-copilot-schemas';
import { ClientErrorCode } from '@/http/codes';
import request, { ApiError } from '@/http/request';

/**
 * Browser service for Chief-of-Staff Briefing, Feishu/Secretary Bot settings, and AI Mail Chat
 * Copilot (`/v1/mail-briefing`, `/v1/mail-bot-settings`, `/v1/mail-ai-chat`).
 */
export const aiCopilotService = {
  async briefing(organizationId: number, windowHours = 24): Promise<MailBriefing> {
    const hours = Number.isSafeInteger(windowHours) && windowHours > 0 ? windowHours : 24;
    const parsed = mailBriefingSchema.safeParse(
      await request.get<unknown>(`/mail-briefing?window_hours=${hours}`, {
        headers: organizationHeaders(organizationId),
      })
    );
    if (!parsed.success) throw invalidResponse();
    return parsed.data;
  },

  async botSettings(organizationId: number): Promise<MailBotSettings> {
    const parsed = mailBotSettingsSchema.safeParse(
      await request.get<unknown>('/mail-bot-settings', {
        headers: organizationHeaders(organizationId),
      })
    );
    if (!parsed.success) throw invalidResponse();
    return parsed.data;
  },

  async saveBotSettings(
    organizationId: number,
    input: MailBotSettingsInput
  ): Promise<MailBotSettings> {
    const parsed = mailBotSettingsSchema.safeParse(
      await request.put<unknown, MailBotSettingsInput>('/mail-bot-settings', input, {
        headers: organizationHeaders(organizationId),
      })
    );
    if (!parsed.success) throw invalidResponse();
    return parsed.data;
  },

  async testBotSettings(
    organizationId: number,
    input?: { kind?: MailBotTestKind }
  ): Promise<void> {
    await request.post<unknown, { kind?: MailBotTestKind } | undefined>(
      '/mail-bot-settings/test',
      input?.kind ? { kind: input.kind } : { kind: 'test' },
      { headers: organizationHeaders(organizationId) }
    );
  },

  async chat(organizationId: number, input: MailAiChatInput): Promise<MailAiChatResponse> {
    const parsed = mailAiChatResponseSchema.safeParse(
      await request.post<unknown, MailAiChatInput>('/mail-ai-chat', input, {
        headers: organizationHeaders(organizationId),
      })
    );
    if (!parsed.success) throw invalidResponse();
    return parsed.data;
  },
};

function organizationHeaders(organizationId: number): Record<string, string> {
  if (!Number.isSafeInteger(organizationId) || organizationId < 1) throw invalidResponse();
  return { 'Organization-Id': String(organizationId) };
}

function invalidResponse(): ApiError {
  return new ApiError(
    'Mail AI copilot service returned an invalid response',
    ClientErrorCode.INVALID_RESPONSE
  );
}
