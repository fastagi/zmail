'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import type { MailAiChatSuggestedDraft } from '@/features/mailbox/ai-copilot-schemas';
import { emptyDraft } from '@/features/mailbox/components/compose-drafts';
import type { ActiveDraft } from '@/features/mailbox/components/inbox/inbox-dialogs';
import {
  BOX_PARAM,
  newMessageSender,
  OPEN_PARAM,
} from '@/features/mailbox/components/inbox/inbox-url';
import type { BriefingMessageSelection } from '@/features/mailbox/components/inbox-briefing-dialog';
import type { InboxItem, Mailbox } from '@/features/mailbox/types';
import { useT } from '@/i18n';

/**
 * Overlay state and actions for AI Chief-of-Staff Briefing, Feishu Bot Settings, and `⌘J` AI Mail
 * Chat Copilot inside the unified inbox workspace.
 */
export function useInboxCopilot({
  organizationId,
  box,
  rows,
  sendable,
  setHeld,
  setDraft,
  replaceParams,
}: {
  organizationId: number;
  box: number | null;
  rows: readonly InboxItem[];
  sendable: readonly Mailbox[];
  setHeld: (item: InboxItem | null) => void;
  setDraft: (draft: ActiveDraft | null) => void;
  replaceParams: (change: (next: URLSearchParams) => void) => void;
}) {
  const t = useT('mailbox');
  const [briefingOpen, setBriefingOpen] = useState(false);
  const [briefingMounted, setBriefingMounted] = useState(false);
  const openBriefing = () => {
    setBriefingMounted(true);
    setBriefingOpen(true);
  };

  const [botSettingsOpen, setBotSettingsOpen] = useState(false);
  const [botSettingsMounted, setBotSettingsMounted] = useState(false);
  const openBotSettings = () => {
    setBotSettingsMounted(true);
    setBotSettingsOpen(true);
  };

  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotMounted, setCopilotMounted] = useState(false);
  const toggleCopilot = () => {
    setCopilotMounted(true);
    setCopilotOpen(open => !open);
  };

  const selectAiMessage = (selection: BriefingMessageSelection) => {
    const matchedRow = rows.find(
      row =>
        row.id === selection.messageId ||
        row.thread?.message_ids.includes(selection.messageId)
    );
    const targetId = matchedRow?.id ?? selection.messageId;
    if (!matchedRow) {
      setHeld({
        id: selection.messageId,
        mailbox_id: selection.mailboxId,
        mailbox_address: selection.mailboxAddress,
        direction: 'inbound',
        status: 'received',
        from: { address: selection.from, name: '' },
        to: [selection.mailboxAddress],
        cc: [],
        subject: selection.subject,
        read: true,
        failure_code: '',
        queued_reason: null,
        last_event: '',
        attachment_count: 0,
        template_id: null,
        created_at: selection.receivedAt,
        placement: 'default',
        folder_id: null,
        label_ids: [],
        starred: false,
        thread_id: selection.threadId || selection.messageId,
        trashed_at: null,
        role_id: null,
        snippet: selection.snippet,
      });
    }
    replaceParams(next => {
      if (box !== null && box !== selection.mailboxId) {
        next.delete(BOX_PARAM);
      }
      next.set(OPEN_PARAM, String(targetId));
    });
  };

  const openSuggestedDraft = (suggested: MailAiChatSuggestedDraft) => {
    if (sendable.length === 0) {
      toast.error(t('inbox.noSendableMailbox'));
      return;
    }
    const sender =
      sendable.find(mailbox => mailbox.id === suggested.mailbox_id) ??
      newMessageSender(sendable, box, organizationId);
    setDraft({
      mailbox: sender,
      draft: {
        ...emptyDraft,
        mode: 'reply',
        to: suggested.to,
        subject: suggested.subject,
        body: suggested.body,
      },
      fromOptions: sendable,
    });
  };

  return {
    briefingOpen,
    setBriefingOpen,
    briefingMounted,
    openBriefing,
    botSettingsOpen,
    setBotSettingsOpen,
    botSettingsMounted,
    openBotSettings,
    copilotOpen,
    setCopilotOpen,
    copilotMounted,
    toggleCopilot,
    selectAiMessage,
    openSuggestedDraft,
  };
}
