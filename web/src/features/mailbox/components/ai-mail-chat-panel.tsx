'use client';

import { useState, type KeyboardEvent } from 'react';
import { Archive, CheckCircle2, Mail, PenLine, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  MAIL_AI_CHAT_HISTORY_MAX,
  MAIL_AI_CHAT_MESSAGE_MAX,
  type MailAiChatActionApplied,
  type MailAiChatActionPreview,
  type MailAiChatCitation,
  type MailAiChatHistoryMessage,
  type MailAiChatSuggestedDraft,
} from '@/features/mailbox/ai-copilot-schemas';
import type { BriefingMessageSelection } from '@/features/mailbox/components/inbox-briefing-dialog';
import { useMailAiChat } from '@/features/mailbox/hooks/use-ai-copilot';
import type { InboxItem, Mailbox } from '@/features/mailbox/types';
import { useT } from '@/i18n';

interface ChatTurn {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  citations?: readonly MailAiChatCitation[];
  suggestedDraft?: MailAiChatSuggestedDraft | null;
  actionPreview?: MailAiChatActionPreview | null;
  actionApplied?: MailAiChatActionApplied | null;
}

const STARTER_KEYS = ['urgent', 'bills', 'archivePromo', 'draftCurrent'] as const;

/**
 * Right-hand `⌘J` (`Ctrl+J`) AI Mail Chat Copilot (`POST /api/mail-ai-chat`): starter prompt chips,
 * clickable message citation pills, 1-click suggested draft composer handoff, and dry-run bulk
 * archive confirmation card.
 */
export function AiMailChatPanel({
  organizationId,
  narrowedMailbox,
  openItem,
  onClose,
  onSelectMessage,
  onOpenSuggestedDraft,
}: {
  organizationId: number;
  narrowedMailbox: Mailbox | null;
  openItem: InboxItem | null;
  onClose: () => void;
  onSelectMessage: (selection: BriefingMessageSelection) => void;
  onOpenSuggestedDraft: (draft: MailAiChatSuggestedDraft) => void;
}) {
  const t = useT('mailbox');
  const chatMutation = useMailAiChat(organizationId);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState('');
  const [nextId, setNextId] = useState(1);

  const historyOf = (currentTurns: readonly ChatTurn[]): MailAiChatHistoryMessage[] =>
    currentTurns
      .slice(-MAIL_AI_CHAT_HISTORY_MAX)
      .map(turn => ({ role: turn.role, content: turn.content }));

  const sendPrompt = (rawPrompt: string) => {
    const trimmed = rawPrompt.trim();
    if (!trimmed || chatMutation.isPending) return;
    const contextualPrompt =
      openItem && /current|open email|\u5f53\u524d\u90ae\u4ef6/iu.test(trimmed)
        ? `${trimmed} (${openItem.subject})`
        : trimmed;
    const userTurn: ChatTurn = { id: nextId, role: 'user', content: trimmed };
    const updatedTurns = [...turns, userTurn];
    setTurns(updatedTurns);
    setNextId(id => id + 2);
    setInput('');

    chatMutation.mutate(
      {
        message: contextualPrompt,
        history: historyOf(turns),
        mailbox_id: narrowedMailbox?.id ?? openItem?.mailbox_id ?? null,
      },
      {
        onSuccess: response => {
          setTurns(current => [
            ...current,
            {
              id: userTurn.id + 1,
              role: 'assistant',
              content: response.reply,
              citations: response.citations,
              suggestedDraft: response.suggested_draft ?? null,
              actionPreview: response.action_preview ?? null,
              actionApplied: response.action_applied ?? null,
            },
          ]);
        },
        onError: () => {
          toast.error(t('copilot.error'));
        },
      }
    );
  };

  const confirmArchive = (turnId: number, preview: MailAiChatActionPreview) => {
    if (chatMutation.isPending) return;
    chatMutation.mutate(
      {
        message: `Confirm archive (${preview.count})`,
        history: historyOf(turns),
        mailbox_id: narrowedMailbox?.id ?? null,
        confirm_action: {
          type: 'archive_messages',
          items: preview.items.map(item => ({
            mailbox_id: item.mailbox_id,
            message_id: item.message_id,
          })),
        },
      },
      {
        onSuccess: response => {
          const applied = response.action_applied ?? {
            type: 'archive_messages',
            applied_count: preview.count,
          };
          setTurns(current =>
            current.map(turn =>
              turn.id === turnId
                ? { ...turn, actionPreview: null, actionApplied: applied }
                : turn
            )
          );
          toast.success(t('copilot.archiveCard.applied', { count: applied.applied_count }));
        },
        onError: () => {
          toast.error(t('copilot.error'));
        },
      }
    );
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendPrompt(input);
    }
  };

  return (
    <aside
      aria-label={t('copilot.title')}
      data-ai-copilot-panel=""
      className="my-2.5 mr-2.5 flex min-h-0 w-full flex-col overflow-hidden rounded-[14px] border border-border-main bg-bg-surface shadow-sm max-lg:fixed max-lg:inset-2.5 max-lg:z-40 max-lg:m-0 max-lg:w-auto lg:w-[350px] lg:flex-none xl:w-[380px]"
    >
      <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Sparkles className="size-4 shrink-0 text-brand" aria-hidden="true" />
            <h2 className="truncate text-[13px] font-semibold text-text-main">
              {t('copilot.title')}
            </h2>
          </div>
          <p className="truncate text-[11px] text-text-muted">
            {narrowedMailbox
              ? t('copilot.subtitleMailbox', { address: narrowedMailbox.address })
              : t('copilot.subtitleAll')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {turns.length > 0 ? (
            <Button
              type="button"
              isIcon
              size="xs"
              variant="ghost"
              aria-label={t('copilot.clear')}
              title={t('copilot.clear')}
              onClick={() => setTurns([])}
            >
              <RotateCcw className="size-3.5" />
            </Button>
          ) : null}
          <Button
            type="button"
            isIcon
            size="xs"
            variant="ghost"
            aria-label={t('copilot.close')}
            title={t('copilot.close')}
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {turns.length === 0 ? (
          <div className="space-y-4 py-2">
            <div className="space-y-1">
              <p className="text-sm font-medium text-text-main">{t('copilot.emptyTitle')}</p>
              <p className="text-xs leading-relaxed text-text-muted">
                {t('copilot.emptyDescription')}
              </p>
            </div>
            <div className="space-y-2">
              <p className="text-[11px] font-medium tracking-wide text-text-faint uppercase">
                {t('copilot.startersLabel')}
              </p>
              <div className="flex flex-col gap-1.5">
                {STARTER_KEYS.map(key => {
                  const label = t(`copilot.starters.${key}`);
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={chatMutation.isPending}
                      onClick={() => sendPrompt(label)}
                      className="rounded-xl border border-border-subtle bg-bg-canvas px-3 py-2 text-left text-xs text-text-subtle transition-colors hover:border-border-main hover:bg-nav-hover hover:text-text-main focus-ring"
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          turns.map(turn =>
            turn.role === 'user' ? (
              <div key={turn.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand px-3.5 py-2 text-xs leading-relaxed text-text-on-brand">
                  {turn.content}
                </div>
              </div>
            ) : (
              <div key={turn.id} className="space-y-2.5 rounded-2xl border border-border-subtle bg-bg-canvas p-3">
                <p className="text-xs leading-relaxed whitespace-pre-wrap text-text-main">
                  {turn.content}
                </p>

                {turn.citations && turn.citations.length > 0 ? (
                  <div className="space-y-1.5 pt-0.5">
                    <p className="text-[10px] font-medium tracking-wide text-text-faint uppercase">
                      {t('copilot.citationsLabel')}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {turn.citations.map(citation => (
                        <button
                          key={`${citation.mailbox_id}-${citation.message_id}`}
                          type="button"
                          data-copilot-citation=""
                          onClick={() =>
                            onSelectMessage({
                              mailboxId: citation.mailbox_id,
                              mailboxAddress: citation.mailbox_address,
                              messageId: citation.message_id,
                              threadId: citation.thread_id,
                              from: citation.from,
                              subject: citation.subject,
                              snippet: citation.snippet,
                              receivedAt: citation.received_at,
                            })
                          }
                          className="inline-flex max-w-full items-center gap-1 rounded-full border border-border-main bg-bg-surface px-2.5 py-1 text-[11px] font-medium text-text-main transition-colors hover:border-brand/50 hover:bg-brand/5 focus-ring"
                        >
                          <Mail className="size-3 shrink-0 text-brand" aria-hidden="true" />
                          <span className="truncate">{citation.subject}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {turn.suggestedDraft ? (
                  <div
                    className="space-y-2 rounded-xl border border-brand/25 bg-bg-surface p-3"
                    data-copilot-draft=""
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-text-main">
                      <PenLine className="size-3.5 text-brand" aria-hidden="true" />
                      {t('copilot.draftCard.title')}
                    </div>
                    <p className="truncate text-[11px] text-text-muted">
                      {t('copilot.draftCard.to', { to: turn.suggestedDraft.to })}
                    </p>
                    <p className="truncate text-[11px] text-text-muted">
                      {t('copilot.draftCard.subject', { subject: turn.suggestedDraft.subject })}
                    </p>
                    <p className="line-clamp-4 text-xs whitespace-pre-wrap text-text-subtle">
                      {turn.suggestedDraft.body}
                    </p>
                    <Button
                      type="button"
                      size="xs"
                      onClick={() => turn.suggestedDraft && onOpenSuggestedDraft(turn.suggestedDraft)}
                    >
                      {t('copilot.draftCard.openComposer')}
                    </Button>
                  </div>
                ) : null}

                {turn.actionPreview ? (
                  <div
                    className="space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/5 p-3"
                    data-copilot-archive-preview=""
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-text-main">
                      <Archive className="size-3.5 text-amber-600" aria-hidden="true" />
                      {t('copilot.archiveCard.title')}
                    </div>
                    <p className="text-xs text-text-subtle">{turn.actionPreview.summary}</p>
                    <ul className="max-h-28 space-y-1 overflow-y-auto text-[11px] text-text-muted">
                      {turn.actionPreview.items.map(item => (
                        <li key={`${item.mailbox_id}-${item.message_id}`} className="truncate">
                          • {item.subject}
                        </li>
                      ))}
                    </ul>
                    <Button
                      type="button"
                      size="xs"
                      disabled={chatMutation.isPending}
                      onClick={() =>
                        turn.actionPreview && confirmArchive(turn.id, turn.actionPreview)
                      }
                    >
                      {chatMutation.isPending
                        ? t('copilot.archiveCard.confirming')
                        : t('copilot.archiveCard.confirm', { count: turn.actionPreview.count })}
                    </Button>
                  </div>
                ) : null}

                {turn.actionApplied ? (
                  <Badge variant="secondary" className="gap-1 text-[11px]">
                    <CheckCircle2 className="size-3 text-emerald-600" aria-hidden="true" />
                    {t('copilot.archiveCard.applied', {
                      count: turn.actionApplied.applied_count,
                    })}
                  </Badge>
                ) : null}
              </div>
            )
          )
        )}

        {chatMutation.isPending ? (
          <p className="text-xs text-text-muted">{t('copilot.thinking')}</p>
        ) : null}
      </div>

      <div className="shrink-0 border-t border-border-subtle p-3">
        <div className="flex items-end gap-2">
          <Textarea
            value={input}
            rows={2}
            maxLength={MAIL_AI_CHAT_MESSAGE_MAX}
            aria-label={t('copilot.inputAria')}
            placeholder={t('copilot.inputPlaceholder')}
            disabled={chatMutation.isPending}
            className="min-h-[56px] flex-1 resize-none text-xs"
            onChange={event => setInput(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <Button
            type="button"
            size="sm"
            isIcon
            aria-label={t('copilot.send')}
            title={t('copilot.send')}
            disabled={input.trim() === '' || chatMutation.isPending}
            onClick={() => sendPrompt(input)}
          >
            <Send className="size-3.5" />
          </Button>
        </div>
      </div>
    </aside>
  );
}
