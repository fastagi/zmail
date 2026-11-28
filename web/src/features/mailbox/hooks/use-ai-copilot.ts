'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { LOCAL_ERROR_HANDLING_META } from '@/config/query-meta';
import type {
  MailAiChatInput,
  MailBotSettingsInput,
  MailBotTestKind,
} from '@/features/mailbox/ai-copilot-schemas';
import { mailboxKeys, validId } from '@/features/mailbox/hooks/use-mailbox';
import { aiCopilotService } from '@/features/mailbox/services/ai-copilot-service';

export function mailBriefingKey(organizationId: number, windowHours = 24) {
  return [...mailboxKeys.organization(organizationId), 'mail-briefing', windowHours] as const;
}

export function mailBotSettingsKey(organizationId: number) {
  return [...mailboxKeys.organization(organizationId), 'mail-bot-settings'] as const;
}

export function useMailBriefing(organizationId: number, windowHours = 24, enabled = true) {
  return useQuery({
    queryKey: mailBriefingKey(organizationId, windowHours),
    queryFn: () => aiCopilotService.briefing(organizationId, windowHours),
    enabled: enabled && validId(organizationId),
    meta: LOCAL_ERROR_HANDLING_META,
  });
}

export function useMailBotSettings(organizationId: number, enabled = true) {
  return useQuery({
    queryKey: mailBotSettingsKey(organizationId),
    queryFn: () => aiCopilotService.botSettings(organizationId),
    enabled: enabled && validId(organizationId),
    meta: LOCAL_ERROR_HANDLING_META,
  });
}

export function useSaveMailBotSettings(organizationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: MailBotSettingsInput) =>
      aiCopilotService.saveBotSettings(organizationId, input),
    meta: LOCAL_ERROR_HANDLING_META,
    onSuccess: saved => {
      queryClient.setQueryData(mailBotSettingsKey(organizationId), saved);
    },
  });
}

export function useTestMailBotSettings(organizationId: number) {
  return useMutation({
    mutationFn: (input?: { kind?: MailBotTestKind }) =>
      aiCopilotService.testBotSettings(organizationId, input),
    meta: LOCAL_ERROR_HANDLING_META,
  });
}

export function useMailAiChat(organizationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: MailAiChatInput) => aiCopilotService.chat(organizationId, input),
    meta: LOCAL_ERROR_HANDLING_META,
    onSuccess: response => {
      if (response.action_applied) {
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: mailboxKeys.inboxes(organizationId) }),
          queryClient.invalidateQueries({ queryKey: mailboxKeys.allInboxCounts(organizationId) }),
          queryClient.invalidateQueries({
            queryKey: [...mailboxKeys.organization(organizationId), 'mail-briefing'],
          }),
        ]);
      }
    },
  });
}
