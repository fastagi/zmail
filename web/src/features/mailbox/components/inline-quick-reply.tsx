'use client';

import { useContext, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BookText, Forward, Maximize2, Reply, ReplyAll, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { AuthStoreContext } from '@/features/auth/store/auth-store';
import { AiReplyIntentBar } from '@/features/mailbox/components/ai-reply-intent-bar';
import { AiRewriteMenu } from '@/features/mailbox/components/ai-rewrite-menu';
import {
  replyAllDraft,
  replyAllRecipients,
  replyDraft,
} from '@/features/mailbox/components/compose-drafts';
import { triageErrorKey } from '@/features/mailbox/components/inbox-triage-panel';
import {
  quickReplyDraftKey,
  readQuickReplyDraft,
  writeQuickReplyDraft,
  type QuickReplyDraft,
} from '@/features/mailbox/components/quick-reply-drafts';
import { useMailReplyDraft, useMailTriageSetting } from '@/features/mailbox/hooks/use-mail-triage';
import { invalidateMail, useSendMailMessage } from '@/features/mailbox/hooks/use-mailbox';
import { splitRecipients } from '@/features/mailbox/schemas';
import type {
  MailReplyDraftBasis,
  MailReplyDraftInput,
  MailReplyDraftTone,
} from '@/features/mailbox/triage-schemas';
import type { MailMessage, SendMailMessageInput } from '@/features/mailbox/types';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

type SavedReplies = typeof import('@/features/mailbox/components/saved-replies-menu');
type QuickReplyMode = QuickReplyDraft['mode'];

function formatSender(from: MailMessage['from']): string {
  return from.name ? `${from.name} <${from.address}>` : from.address;
}

/**
 * Gmail-style bottom action row and expandable inline reply box for the unified inbox reading pane.
 * Collapsed, it offers pill buttons for Reply, Reply all (only when there are multiple recipients),
 * and Forward. Clicking Reply or Reply all expands an inline reply composer right below the thread
 * with 1-click AI quick-intent pills, basis citations, and a Pop out button.
 *
 * What the member types is never dropped without a way back: it is kept per message while they
 * move through the list, Pop out carries it into the full composer, and discarding it or letting
 * an AI draft replace it offers Undo.
 */
export function InlineQuickReply({
  organizationId,
  mailboxId,
  mailboxAddress,
  replyTarget,
  forwardTarget,
  onPopOutReply,
  onPopOutReplyAll,
  onForward,
}: {
  organizationId: number;
  mailboxId: number;
  mailboxAddress: string;
  replyTarget: MailMessage | undefined;
  forwardTarget: MailMessage | undefined;
  onPopOutReply: (message: MailMessage, typed?: string) => void;
  onPopOutReplyAll: (message: MailMessage, typed?: string) => void;
  onForward: (message: MailMessage) => void;
}) {
  const t = useT('mailbox');
  const queryClient = useQueryClient();
  const sendMail = useSendMailMessage(organizationId, mailboxId);
  const aiDraft = useMailReplyDraft(organizationId);
  // AI drafts need a model on the instance, triage on, and drafts on; otherwise nothing AI shows.
  const triageSetting = useMailTriageSetting(organizationId).data;
  const canDraft =
    triageSetting?.available === true && triageSetting.enabled && triageSetting.draft_enabled;
  const userId = useContext(AuthStoreContext)?.getState().user?.id;
  const draftKey = replyTarget
    ? quickReplyDraftKey(userId, organizationId, mailboxId, replyTarget.id)
    : null;
  // The pane remounts this box for each message, so the kept draft is read once, on mount.
  const [kept] = useState(() => (draftKey ? readQuickReplyDraft(draftKey) : null));
  const [mode, setMode] = useState<QuickReplyMode | null>(kept?.mode ?? null);
  const [body, setBody] = useState(kept?.body ?? '');
  const [activeTone, setActiveTone] = useState<MailReplyDraftTone | null>(null);
  const [basis, setBasis] = useState<readonly MailReplyDraftBasis[]>([]);
  const [draftError, setDraftError] = useState<unknown>(null);
  // Saved replies load when first asked for; the inbox opens without them.
  const [savedReplies, setSavedReplies] = useState<SavedReplies | null>(null);
  const [hints, setHints] = useState<readonly string[]>(kept?.hints ?? []);
  const [unfilled, setUnfilled] = useState<readonly string[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // Only a box the member opens takes focus. A restored draft does not: they arrived with j/k or a
  // click on the list, and focus in the box would swallow the next shortcut.
  const focusOnOpen = useRef(false);

  const allRecipients = replyTarget
    ? replyAllRecipients(replyTarget, mailboxAddress)
    : { to: [], cc: [] };
  const canReplyAll =
    replyTarget !== undefined && allRecipients.to.length + allRecipients.cc.length > 1;

  useEffect(() => {
    if (mode !== null && focusOnOpen.current) {
      focusOnOpen.current = false;
      textareaRef.current?.focus();
    }
  }, [mode]);

  const open = (next: QuickReplyMode) => {
    focusOnOpen.current = true;
    setMode(next);
  };

  useEffect(() => {
    if (draftKey) writeQuickReplyDraft(draftKey, mode === null ? null : { mode, body, hints });
  }, [draftKey, mode, body, hints]);

  if (!replyTarget && !forwardTarget) return null;

  const collapse = () => {
    setMode(null);
    setBody('');
    setActiveTone(null);
    setBasis([]);
    setDraftError(null);
    setHints([]);
    setUnfilled([]);
  };

  const loadSavedReplies = () =>
    import('@/features/mailbox/components/saved-replies-menu').then(setSavedReplies, () =>
      toast.error(t('templates.gallery.loadFailed'))
    );

  /** Closes the box; text that was typed can come back from the toast. */
  const discard = () => {
    const typed = body;
    const typedMode = mode;
    const typedHints = hints;
    collapse();
    if (typed.trim() === '' || typedMode === null) return;
    toast(t('quickReply.discarded'), {
      action: {
        label: t('compose.undo'),
        onClick: () => {
          // The member may have moved on; the kept copy brings it back when they return.
          if (draftKey) {
            writeQuickReplyDraft(draftKey, { mode: typedMode, body: typed, hints: typedHints });
          }
          setBody(typed);
          setHints(typedHints);
          open(typedMode);
        },
      },
    });
  };

  const handleGenerateAiDraft = (input: MailReplyDraftInput) => {
    if (!replyTarget || aiDraft.isPending) return;
    setActiveTone(input.tone ?? null);
    setDraftError(null);
    const typed = body;
    aiDraft.mutate(
      {
        mailboxId,
        messageId: replyTarget.id,
        ...(input.tone ? { tone: input.tone } : {}),
        ...(input.instructions ? { instructions: input.instructions } : {}),
      },
      {
        onSuccess: generated => {
          setBody(generated.body);
          setBasis(generated.basis);
          textareaRef.current?.focus();
          if (typed.trim() !== '' && typed !== generated.body) {
            toast(t('quickReply.replacedByAi'), {
              action: { label: t('compose.undo'), onClick: () => setBody(typed) },
            });
          }
        },
        onError: failure => {
          setDraftError(failure);
        },
      }
    );
  };

  const handlePopOut = () => {
    if (!replyTarget || mode === null) return;
    const currentMode = mode;
    const typed = body;
    collapse();
    if (currentMode === 'replyAll') onPopOutReplyAll(replyTarget, typed);
    else onPopOutReply(replyTarget, typed);
  };

  const handleSend = async (incomplete = false) => {
    const trimmedBody = body.trim();
    if (!replyTarget || mode === null || trimmedBody === '' || sendMail.isPending) return;

    const missing = hints.filter(hint => body.includes(hint));
    if (missing.length > 0 && !incomplete) {
      if (!savedReplies) await loadSavedReplies();
      setUnfilled(missing.sort((left, right) => body.indexOf(left) - body.indexOf(right)));
      return;
    }
    setUnfilled([]);

    const prefixSubject = (subject: string) => t('compose.replySubject', { subject });
    const draft =
      mode === 'replyAll'
        ? replyAllDraft(replyTarget, mailboxAddress, {
            prefixSubject,
            quotedHeader: params => t('compose.quotedHeader', params),
            formatDate: iso => iso,
          })
        : replyDraft(replyTarget, prefixSubject);

    const to = splitRecipients(draft.to);
    const cc = splitRecipients(draft.cc ?? '');
    const subject = draft.subject.trim() || prefixSubject(t('list.noSubject'));

    const payload: SendMailMessageInput = {
      to,
      ...(cc.length > 0 ? { cc } : {}),
      subject,
      text: trimmedBody,
      ...(draft.inReplyTo ? { in_reply_to: draft.inReplyTo } : {}),
    };

    try {
      const sent = await sendMail.mutateAsync(payload);
      collapse();
      toast.success(t(sent?.queued_reason === 'send_limit' ? 'messages.queued' : 'messages.sent'));
      void invalidateMail(queryClient, organizationId, mailboxId);
    } catch (failure) {
      toast.error(t(resolveMailboxErrorKey(failure)));
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void handleSend();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (body.trim() === '') collapse();
    }
  };

  if (mode !== null && replyTarget) {
    const senderLabel = formatSender(replyTarget.from);
    const headerRecipient =
      mode === 'replyAll'
        ? allRecipients.to
            .map(addr =>
              addr === replyTarget.from.address.trim().toLowerCase() ? senderLabel : addr
            )
            .join(', ')
        : senderLabel;

    return (
      <div data-inline-quick-reply="expanded" className="mt-6 w-full max-w-[760px] px-5 sm:px-7">
        <div className="rounded-[14px] bg-bg-surface px-1.5 pt-1 pb-1.5 shadow-hairline transition-all motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-150">
          <div className="flex items-start justify-between gap-2 px-2 pt-1.5 pb-1">
            <div className="min-w-0 flex-1 text-xs text-text-muted">
              <div className="flex items-center gap-1.5">
                {mode === 'replyAll' ? (
                  <ReplyAll className="size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Reply className="size-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="truncate font-medium text-text-main">
                  {mode === 'replyAll'
                    ? t('quickReply.replyAllTo', { recipients: headerRecipient })
                    : t('quickReply.replyTo', { recipient: headerRecipient })}
                </span>
              </div>
              {mode === 'replyAll' && allRecipients.cc.length > 0 ? (
                <p className="mt-0.5 truncate pl-5 text-[11px] text-text-faint">
                  {t('quickReply.cc', { recipients: allRecipients.cc.join(', ') })}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="gap-1 text-text-muted hover:text-text-main"
                onClick={handlePopOut}
              >
                <Maximize2 className="size-3" aria-hidden="true" />
                <span>{t('quickReply.popOut')}</span>
              </Button>
              <Button
                type="button"
                isIcon
                size="xs"
                variant="ghost"
                aria-label={t('quickReply.discard')}
                title={t('quickReply.discard')}
                className="text-text-muted hover:text-text-main"
                onClick={discard}
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>

          {canDraft ? (
            <div className="px-2 py-1.5">
              <AiReplyIntentBar
                disabled={aiDraft.isPending || sendMail.isPending}
                activeTone={activeTone}
                onGenerate={handleGenerateAiDraft}
              />
              {basis.length > 0 ? (
                <p className="mt-1.5 text-[11px] text-text-muted" data-inline-reply-basis="">
                  {t('triage.draft.basis', {
                    items: basis.map(item => item.label || `#${item.id}`).join(' · '),
                  })}
                </p>
              ) : null}
              {draftError ? (
                <p role="alert" className="mt-1.5 text-[11px] text-error">
                  {t(triageErrorKey(draftError))}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="px-1">
            <Textarea
              ref={textareaRef}
              value={body}
              rows={4}
              aria-label={t('quickReply.placeholder')}
              placeholder={
                aiDraft.isPending ? t('triage.draft.generating') : t('quickReply.placeholder')
              }
              disabled={sendMail.isPending}
              variant="ghost"
              className="min-h-[88px] px-1 py-2 text-[13.5px] md:text-[13.5px]"
              onChange={event => setBody(event.target.value)}
              onKeyDown={handleKeyDown}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5 px-1 pt-1.5 pb-0.5">
            <Button
              type="button"
              size="sm"
              className="h-[30px] px-3 text-[12.5px]"
              disabled={body.trim() === '' || sendMail.isPending}
              onClick={() => void handleSend()}
            >
              <span>{sendMail.isPending ? t('quickReply.sending') : t('quickReply.send')}</span>
            </Button>
            {canDraft ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-[30px] px-2.5 text-[12.5px]"
                disabled={aiDraft.isPending || sendMail.isPending}
                onClick={() => handleGenerateAiDraft({})}
              >
                <Sparkles className="size-[13px]" aria-hidden="true" />
                <span>{t('quickReply.draftWithAi')}</span>
              </Button>
            ) : null}
            {canDraft && body.trim() !== '' ? (
              <AiRewriteMenu
                organizationId={organizationId}
                mailboxId={mailboxId}
                text={body}
                disabled={sendMail.isPending}
                onRewritten={next => {
                  setBody(next);
                  textareaRef.current?.focus();
                }}
              />
            ) : null}
            {savedReplies ? (
              <savedReplies.SavedRepliesMenu
                organizationId={organizationId}
                senderName={replyTarget.from.name}
                textareaRef={textareaRef}
                disabled={sendMail.isPending}
                onBodyChange={(next, added) => {
                  setBody(next);
                  setHints(current => [...new Set([...current, ...added])]);
                }}
              />
            ) : (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-[30px] px-2.5 text-[12.5px]"
                disabled={sendMail.isPending}
                onClick={() => void loadSavedReplies()}
              >
                <BookText className="size-[13px]" aria-hidden="true" />
                <span>{t('templates.replies.title')}</span>
              </Button>
            )}
            <span className="ml-auto hidden text-[11.5px] text-text-muted sm:inline">
              {t('quickReply.shortcutHint')}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-[30px] px-2.5 text-[12.5px]"
              disabled={sendMail.isPending}
              onClick={discard}
            >
              {t('actions.cancel')}
            </Button>
          </div>
        </div>
        {savedReplies && unfilled.length > 0 ? (
          <savedReplies.UnfilledReplyDialog
            items={unfilled}
            textareaRef={textareaRef}
            onClose={() => setUnfilled([])}
            onSend={() => void handleSend(true)}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div data-inline-quick-reply="collapsed" className="mt-6 w-full max-w-[760px] px-5 sm:px-7">
      <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-5">
        {replyTarget ? (
          <Button
            type="button"
            size="sm"
            // Reply is what most messages call for, so it leads; the alternatives stay outlined.
            variant="default"
            aria-label={t('quickReply.replyAria')}
            className="gap-1.5 rounded-full px-4"
            onClick={() => open('reply')}
          >
            <Reply className="size-3.5" aria-hidden="true" />
            <span>{t('quickReply.reply')}</span>
          </Button>
        ) : null}
        {canReplyAll ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={t('quickReply.replyAllAria')}
            className="gap-1.5 rounded-full px-4"
            onClick={() => open('replyAll')}
          >
            <ReplyAll className="size-3.5" aria-hidden="true" />
            <span>{t('quickReply.replyAll')}</span>
          </Button>
        ) : null}
        {forwardTarget ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={t('quickReply.forwardAria')}
            className="gap-1.5 rounded-full px-4"
            onClick={() => onForward(forwardTarget)}
          >
            <Forward className="size-3.5" aria-hidden="true" />
            <span>{t('quickReply.forward')}</span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
