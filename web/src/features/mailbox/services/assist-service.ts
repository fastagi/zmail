import type { z } from 'zod/mini';

import {
  MAIL_ASSIST_LANGUAGES,
  MAIL_REWRITE_ACTIONS,
  MAIL_REWRITE_INSTRUCTIONS_MAX,
  MAIL_REWRITE_TEXT_MAX,
  mailRewriteSchema,
  mailSummarySchema,
  mailTranslationSchema,
  type MailAssistLanguage,
  type MailRewriteInput,
  type MailSummary,
  type MailTranslation,
} from '@/features/mailbox/assist-schemas';
import { ClientErrorCode } from '@/http/codes';
import {
  assertContract,
  type Accepts,
  type ContractData,
  type ContractRequest,
  type Sends,
} from '@/http/contract';
import request, { ApiError } from '@/http/request';

/**
 * Browser service for AI reading and writing help in `contracts/mail/TRIAGE_AND_AGENTS.md`. Nothing
 * it returns is stored; the API decides who may ask.
 */
export const assistService = {
  async summary(
    organizationId: number,
    mailboxId: number,
    messageId: number,
    language: MailAssistLanguage
  ): Promise<MailSummary> {
    validId(mailboxId);
    validId(messageId);
    validLanguage(language);
    const parsed = mailSummarySchema.safeParse(
      await request.post<unknown, { language: MailAssistLanguage }>(
        `/mailboxes/${mailboxId}/messages/${messageId}/summaries`,
        { language },
        { headers: organizationHeaders(organizationId) }
      )
    );
    if (!parsed.success) throw invalidResponse();
    return parsed.data;
  },

  async translation(
    organizationId: number,
    mailboxId: number,
    messageId: number,
    language: MailAssistLanguage
  ): Promise<MailTranslation> {
    validId(mailboxId);
    validId(messageId);
    validLanguage(language);
    const parsed = mailTranslationSchema.safeParse(
      await request.post<unknown, { language: MailAssistLanguage }>(
        `/mailboxes/${mailboxId}/messages/${messageId}/translations`,
        { language },
        { headers: organizationHeaders(organizationId) }
      )
    );
    if (!parsed.success) throw invalidResponse();
    return parsed.data;
  },

  async rewrite(
    organizationId: number,
    mailboxId: number,
    input: MailRewriteInput
  ): Promise<string> {
    validId(mailboxId);
    const text = input.text.trim();
    const instructions = input.instructions?.trim();
    if (
      !text ||
      text.length > MAIL_REWRITE_TEXT_MAX ||
      !(MAIL_REWRITE_ACTIONS as readonly string[]).includes(input.action) ||
      (instructions && instructions.length > MAIL_REWRITE_INSTRUCTIONS_MAX)
    ) {
      throw invalidResponse();
    }
    if (input.language) validLanguage(input.language);
    const payload: MailRewriteInput = {
      text,
      action: input.action,
      ...(input.language ? { language: input.language } : {}),
      ...(instructions ? { instructions } : {}),
    };
    const parsed = mailRewriteSchema.safeParse(
      await request.post<unknown, MailRewriteInput>(
        `/mailboxes/${mailboxId}/text-rewrites`,
        payload,
        {
          headers: organizationHeaders(organizationId),
        }
      )
    );
    if (!parsed.success) throw invalidResponse();
    return parsed.data.text;
  },
};

function organizationHeaders(organizationId: number): Record<string, string> {
  validId(organizationId);
  return { 'Organization-Id': String(organizationId) };
}

function validId(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw invalidResponse();
}

function validLanguage(value: string): void {
  if (!(MAIL_ASSIST_LANGUAGES as readonly string[]).includes(value)) throw invalidResponse();
}

function invalidResponse(): ApiError {
  return new ApiError(
    'Mail assist service returned an invalid response',
    ClientErrorCode.INVALID_RESPONSE
  );
}

assertContract<
  Accepts<z.input<typeof mailSummarySchema>, ContractData<'createMailMessageSummary', 200>>
>();
assertContract<
  Accepts<z.input<typeof mailTranslationSchema>, ContractData<'createMailMessageTranslation', 200>>
>();
assertContract<
  Accepts<z.input<typeof mailRewriteSchema>, ContractData<'createMailTextRewrite', 200>>
>();
assertContract<
  Sends<{ language: MailAssistLanguage }, ContractRequest<'createMailMessageSummary'>>
>();
assertContract<Sends<MailRewriteInput, ContractRequest<'createMailTextRewrite'>>>();
