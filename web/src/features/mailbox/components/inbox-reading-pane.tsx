'use client';

import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { type InfiniteData, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Forward,
  Info,
  Reply,
  ReplyAll,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { InboxTriagePanel } from '@/features/mailbox/components/inbox-triage-panel';
import { InlineQuickReply } from '@/features/mailbox/components/inline-quick-reply';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { originOf, toastWithUndo } from '@/features/mailbox/components/message-actions';
import { rowMessageIds, rowUnread } from '@/features/mailbox/components/message-rows';
import {
  MessageDetail,
  ThreadView,
  type ReaderProps,
} from '@/features/mailbox/components/thread-view';
import {
  markInboxRowRead,
  useUpdateInboxMessage,
  useUpdateInboxMessages,
} from '@/features/mailbox/hooks/use-inbox';
import {
  mailboxKeys,
  useMailMessage,
  useMailThread,
  useMarkMailMessageRead,
} from '@/features/mailbox/hooks/use-mailbox';
import type { InboxItem, InboxPage, MailMessage, Mailbox } from '@/features/mailbox/types';
import { providerName } from '@/features/mailbox/utils/external-mail';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { useT } from '@/i18n';
import { cn } from '@/utils';

/** What the reading pane does besides the row's own mailbox: moving through the list, replying. */
export type InboxReaderNavigation = Omit<
  ReaderProps,
  'mailboxId' | 'mailboxAddress' | 'canSend' | 'canOrganize' | 'onLeave'
>;

/**
 * The AI triage block of the pane, given only while the organization's triage is on: the override
 * menu's state, which the `F` key opens, and what "use this draft" does with a reply draft.
 */
export interface InboxTriagePaneProps {
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onUseDraft: (message: MailMessage, body: string) => void;
}

/** What the keyboard asks of the open row; the caller checks the mailbox's access first. */
export interface InboxPaneActions {
  archive: () => void;
  trash: () => void;
  star: () => void;
  reply: () => void;
  replyAll: () => void;
  forward: () => void;
}

/**
 * The open mail is gone for the caller: its mailbox is no longer readable (the API answers a
 * mailbox it cannot read as not found), or the message itself left the mailbox.
 */
function isMailGone(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.errorCode === ApiErrorCode.MAILBOX_NOT_FOUND ||
      error.errorCode === ApiErrorCode.MAILBOX_MESSAGE_NOT_FOUND)
  );
}

/** The newest inbound message, which Reply and Reply all answer; none when all were sent. */
function newestInbound(messages: readonly MailMessage[]): MailMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].direction === 'inbound') return messages[index];
  }
  return undefined;
}

/**
 * The open row of the unified inbox, read in its own mailbox (§11.0, §11.6): a 52px bar, then a
 * 640px article. A thread row shows the thread, a single row the message. Opening unread mail
 * marks it read, shown at once in the list and put back if the request fails. The bar goes back
 * to the list below 1024px, where the list and the pane take turns, and steps to the previous or
 * next row; with the mailbox's `send` it holds Reply, Reply all, and Forward (answering the newest
 * inbound message, forwarding the newest) and Archive and Delete, which act on every message the
 * row stands for. When the mailbox stopped being readable since the list loaded, the pane says so
 * and `onUnavailable` refreshes what is listed, once per row.
 *
 * `access` is the row's mailbox access from the mailbox list, null when it is no longer listed.
 * `roleName` names the mailbox's role in the line above the subject. While the mail can be read,
 * `actionsRef` holds what the keyboard may ask of it; its star stars the row (every message of a
 * thread), shown in the list at once and put back if the request fails.
 *
 * `externalProvider` names the connector of an `external` mailbox, null for Zmail's own. Its mail
 * is a copy: Reply, Reply all, and Forward show only with `send` (granted when the account was bound
 * with its SMTP server), Archive and Delete only with `organize`, and without `send` the bar says
 * where the mail came from.
 */
export function InboxReadingPane({
  item,
  access,
  shared = false,
  roleName = null,
  navigation,
  onUnavailable,
  actionsRef,
  triage = null,
  externalProvider = null,
}: {
  item: InboxItem;
  access: Mailbox['access'] | null;
  /** The mailbox is shared, so its conversations can be assigned. */
  shared?: boolean;
  externalProvider?: string | null;
  roleName?: string | null;
  navigation: InboxReaderNavigation;
  onUnavailable: () => void;
  actionsRef?: RefObject<InboxPaneActions | null>;
  triage?: InboxTriagePaneProps | null;
}) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const queryClient = useQueryClient();
  const markRead = useMarkMailMessageRead(organizationId);
  const updateInbox = useUpdateInboxMessages(organizationId);
  const updateStar = useUpdateInboxMessage(organizationId);
  const readable = access?.view === true;
  const thread = useMailThread(
    organizationId,
    item.mailbox_id,
    readable && item.thread ? item.thread_id : null
  );
  const detail = useMailMessage(
    organizationId,
    item.mailbox_id,
    readable && !item.thread ? item.id : null
  );
  const gone = isMailGone(item.thread ? thread.error : detail.error);
  // Either the mailbox list already knows the view is gone, or the API just said so.
  const unavailable = !readable || gone;
  const external = externalProvider !== null;
  // A copy of an outside account is answered only through its own server (`send`) and moves only
  // with `organize`.
  const canReply = access?.send === true;
  const canMove = external ? access?.organize === true : access?.send === true;
  const marked = useRef<number | null>(null);
  const reported = useRef<number | null>(null);

  useEffect(() => {
    if (!readable || marked.current === item.id) return;
    // Check read state once per open item so marking a read message unread while the pane is still
    // mounted does not immediately re-mark it read.
    marked.current = item.id;
    if (!rowUnread(item)) return;
    const rollback = markInboxRowRead(queryClient, organizationId, item.id);
    const onError = (failure: unknown) => {
      rollback();
      // Mail that is gone has its own notice in the pane.
      if (!isMailGone(failure)) toast.error(t(resolveMailboxErrorKey(failure)));
    };
    const ids = rowMessageIds(item);
    if (ids.length === 1) {
      markRead.mutate({ mailboxId: item.mailbox_id, messageId: ids[0] }, { onError });
    } else {
      updateInbox.mutate({ mailboxId: item.mailbox_id, message_ids: ids, read: true }, { onError });
    }
  }, [item, readable, queryClient, organizationId, markRead, updateInbox, t]);

  useEffect(() => {
    if (!unavailable || reported.current === item.id) return;
    reported.current = item.id;
    onUnavailable();
  }, [unavailable, item.id, onUnavailable]);

  // Rows whose archive or delete is on its way; another row may be moved meanwhile.
  const moving = useRef(new Set<number>());
  /**
   * Archives or deletes the row: it leaves the list at once and the next row opens. A failed
   * request puts the row back; a done one offers for 5 seconds to put every message back where it
   * was.
   */
  const move = async (placement: 'archive' | 'trash') => {
    const target = item;
    if (moving.current.has(target.id)) return;
    moving.current.add(target.id);
    const messageIds = rowMessageIds(target);
    const origin = originOf(target);
    // The row leaves every cached listing at once, and the row after it opens (or the list).
    const queryKey = mailboxKeys.inboxes(organizationId);
    const snapshot = queryClient.getQueriesData<InfiniteData<InboxPage>>({ queryKey });
    queryClient.setQueriesData<InfiniteData<InboxPage>>({ queryKey }, listing =>
      listing?.pages
        ? {
            ...listing,
            pages: listing.pages.map(page => ({
              ...page,
              items: page.items.filter(row => row.id !== target.id),
            })),
          }
        : listing
    );
    (navigation.onNext ?? navigation.onClose)();
    try {
      await updateInbox.mutateAsync({
        mailboxId: target.mailbox_id,
        message_ids: messageIds,
        placement,
      });
      toastWithUndo(
        t(placement === 'archive' ? 'messages.archived' : 'messages.trashed'),
        t('actions.undo'),
        () =>
          updateInbox
            .mutateAsync({ mailboxId: target.mailbox_id, message_ids: messageIds, ...origin })
            .catch((failure: unknown) => {
              toast.error(t(resolveMailboxErrorKey(failure)));
            })
      );
    } catch (failure) {
      for (const [key, listing] of snapshot) queryClient.setQueryData(key, listing);
      toast.error(t(resolveMailboxErrorKey(failure)));
    } finally {
      moving.current.delete(target.id);
    }
  };
  const starred = item.thread?.starred ?? item.starred;
  const toggleStar = () =>
    updateStar.mutate(
      { item, starred: !starred },
      { onError: failure => toast.error(t(resolveMailboxErrorKey(failure))) }
    );
  const messages: readonly MailMessage[] =
    (item.thread ? thread.data : detail.data ? [detail.data] : undefined) ?? [];
  const replyTarget = newestInbound(messages);
  const newest = messages.at(-1);
  const reply = () => replyTarget && navigation.onReply(replyTarget);
  const replyAll = () => replyTarget && navigation.onReplyAll(replyTarget);
  const forward = () => newest && navigation.onForward(newest);

  useEffect(() => {
    if (!actionsRef || unavailable) return;
    actionsRef.current = {
      archive: () => void move('archive'),
      trash: () => void move('trash'),
      star: toggleStar,
      reply,
      replyAll,
      forward,
    };
    return () => {
      actionsRef.current = null;
    };
  });
  // Mail the mailbox sent is from it; each message names its own recipients.
  const sent = item.direction === 'outbound';
  const kicker = roleName
    ? t(sent ? 'inbox.reader.fromRole' : 'inbox.reader.toRole', {
        address: item.mailbox_address,
        role: roleName,
      })
    : t(sent ? 'inbox.reader.from' : 'inbox.reader.to', { address: item.mailbox_address });

  let body: ReactNode;
  if (unavailable) {
    body = (
      <div className="w-full max-w-[760px] px-5 sm:px-7">
        <Alert>
          <Info className="size-4" aria-hidden="true" />
          <AlertDescription>{t('inbox.unavailable')}</AlertDescription>
        </Alert>
      </div>
    );
  } else {
    const reader: ReaderProps = {
      ...navigation,
      mailboxId: item.mailbox_id,
      mailboxAddress: item.mailbox_address,
      canSend: canReply,
      canOrganize: access.organize,
      shared: shared && !external,
    };
    body = item.thread ? (
      <ThreadView
        key={item.id}
        threadId={item.thread_id}
        variant="article"
        kicker={kicker}
        {...reader}
      />
    ) : (
      <MessageDetail
        key={item.id}
        messageId={item.id}
        variant="article"
        kicker={kicker}
        {...reader}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="@container flex h-[52px] shrink-0 items-center gap-2 border-b border-border-subtle px-3 text-xs text-text-muted sm:gap-3.5 sm:px-7">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          icon={<ArrowLeft className="size-4" />}
          className="-ml-2 shrink-0 lg:hidden"
          title={t('actions.back')}
          onClick={navigation.onClose}
        >
          <span className="@max-xl:sr-only">{t('actions.back')}</span>
        </Button>
        {!unavailable && (canReply || canMove) ? (
          <div
            role="toolbar"
            aria-label={t('inbox.actions.label')}
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto @xl:gap-3.5"
          >
            {/* Like a mail client: what to do with the message first, then the replies, all
                beside the content instead of at the two ends of a wide pane. */}
            {canMove ? (
              <>
                <ToolbarAction
                  label={t('inbox.actions.archive')}
                  icon={<Archive className="size-4" />}
                  keyCap="E"
                  onClick={() => void move('archive')}
                />
                <ToolbarAction
                  label={t('inbox.actions.trash')}
                  icon={<Trash2 className="size-4" />}
                  keyCap="#"
                  onClick={() => void move('trash')}
                />
              </>
            ) : null}
            {canMove && canReply ? (
              <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border-subtle" />
            ) : null}
            {canReply ? (
              <>
                <ToolbarAction
                  label={t('actions.reply')}
                  icon={<Reply className="size-4" />}
                  keyCap="R"
                  disabled={!replyTarget}
                  onClick={reply}
                />
                <ToolbarAction
                  label={t('actions.replyAll')}
                  icon={<ReplyAll className="size-4" />}
                  keyCap="A"
                  disabled={!replyTarget}
                  onClick={replyAll}
                />
                <ToolbarAction
                  label={t('actions.forward')}
                  icon={<Forward className="size-4" />}
                  keyCap="F"
                  disabled={!newest}
                  onClick={forward}
                />
              </>
            ) : null}
          </div>
        ) : !unavailable && external ? (
          <ReadOnlyNote
            text={t('external.reader.readOnly', {
              provider: providerName(externalProvider) || t('external.providerFallback'),
            })}
          />
        ) : (
          <span className="flex-1" />
        )}
        <div className="flex shrink-0 items-center">
          <Button
            type="button"
            isIcon
            size="sm"
            variant="ghost"
            disabled={!navigation.onPrevious}
            aria-label={t('message.previous')}
            title={t('message.previous')}
            onClick={navigation.onPrevious ?? undefined}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            type="button"
            isIcon
            size="sm"
            variant="ghost"
            disabled={!navigation.onNext}
            aria-label={t('message.next')}
            title={t('message.next')}
            onClick={navigation.onNext ?? undefined}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-[34px]">
        {triage && !unavailable && item.direction === 'inbound' ? (
          <InboxTriagePanel
            item={item}
            replyTarget={replyTarget}
            canSend={canReply}
            menuOpen={triage.menuOpen}
            onMenuOpenChange={triage.onMenuOpenChange}
            onUseDraft={triage.onUseDraft}
          />
        ) : null}
        {body}
        {canReply && !unavailable && (replyTarget || newest) ? (
          <InlineQuickReply
            key={`quick-reply-${item.id}`}
            organizationId={organizationId}
            mailboxId={item.mailbox_id}
            mailboxAddress={item.mailbox_address}
            replyTarget={replyTarget}
            forwardTarget={newest}
            onPopOutReply={navigation.onReply}
            onPopOutReplyAll={navigation.onReplyAll}
            onForward={navigation.onForward}
          />
        ) : null}
      </div>
    </div>
  );
}

/** Where a read-only copy came from; the full sentence shows on hover when it is cut short. */
function ReadOnlyNote({ text }: { text: string }) {
  return (
    <p className="min-w-0 flex-1 truncate" title={text} data-reader-read-only="">
      {text}
    </p>
  );
}

/** A labelled toolbar action with its key cap; the cap is not part of its name. */
function ToolbarAction({
  label,
  icon,
  keyCap,
  disabled = false,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  keyCap: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  // A narrow pane (below 36rem) shows each action as its icon, keeping the label as its name and
  // tooltip, so Archive and Delete stay in view instead of scrolling off the bar.
  return (
    <button
      type="button"
      disabled={disabled}
      title={`${label} (${keyCap})`}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-md whitespace-nowrap text-text-muted focus-ring hover:text-text-main motion-reduce:transition-none',
        '@max-xl:size-8 @max-xl:justify-center @max-xl:hover:bg-accent',
        'disabled:pointer-events-none disabled:opacity-50'
      )}
      onClick={onClick}
    >
      <span aria-hidden="true" className="@xl:hidden">
        {icon}
      </span>
      <span className="@max-xl:sr-only">{label}</span>
      <Kbd aria-hidden="true" className="@max-xl:hidden">
        {keyCap}
      </Kbd>
    </button>
  );
}
