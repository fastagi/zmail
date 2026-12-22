'use client';

import { useMutation, useQuery } from '@tanstack/react-query';

import { LOCAL_ERROR_HANDLING_META } from '@/config/query-meta';
import type { MailAssistLanguage, MailRewriteInput } from '@/features/mailbox/assist-schemas';
import { mailboxKeys } from '@/features/mailbox/hooks/use-mailbox';
import { assistService } from '@/features/mailbox/services/assist-service';

/** A thread summary, kept for the session so reopening a message costs no second AI call. */
export function useMailSummary(
  organizationId: number,
  mailboxId: number,
  messageId: number,
  language: MailAssistLanguage,
  enabled: boolean
) {
  return useQuery({
    queryKey: [
      ...mailboxKeys.organization(organizationId),
      'mail-summary',
      mailboxId,
      messageId,
      language,
    ] as const,
    queryFn: () => assistService.summary(organizationId, mailboxId, messageId, language),
    enabled: enabled && organizationId > 0 && mailboxId > 0 && messageId > 0,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 30 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    meta: LOCAL_ERROR_HANDLING_META,
  });
}

/** A message translation, fetched only when the reader asks for it. */
export function useMailTranslation(
  organizationId: number,
  mailboxId: number,
  messageId: number,
  language: MailAssistLanguage,
  enabled: boolean
) {
  return useQuery({
    queryKey: [
      ...mailboxKeys.organization(organizationId),
      'mail-translation',
      mailboxId,
      messageId,
      language,
    ] as const,
    queryFn: () => assistService.translation(organizationId, mailboxId, messageId, language),
    enabled: enabled && organizationId > 0 && mailboxId > 0 && messageId > 0,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 30 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    meta: LOCAL_ERROR_HANDLING_META,
  });
}

/** Rewrites text being written; the result lives only in this mutation. */
export function useMailRewrite(organizationId: number) {
  return useMutation({
    mutationFn: ({ mailboxId, ...input }: { mailboxId: number } & MailRewriteInput) =>
      assistService.rewrite(organizationId, mailboxId, input),
    meta: LOCAL_ERROR_HANDLING_META,
  });
}
