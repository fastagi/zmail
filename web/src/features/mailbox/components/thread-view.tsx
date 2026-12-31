'use client';

import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Inbox,
  Link2,
} from 'lucide-react';
import { toast } from 'sonner';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { LinkifiedText } from '@/features/mailbox/components/linkified-text';
import { MailHtmlFrame } from '@/features/mailbox/components/mail-html-frame';
import { TRACKING_HINT_RE } from '@/features/mailbox/utils/tracking-hint';
import { VERIFICATION_HINT_RE } from '@/features/mailbox/utils/verification-hint';
import { KEY_FACTS_HINT_RE } from '@/features/mailbox/utils/key-facts-hint';
import { UNSUBSCRIBE_HINT_RE } from '@/features/mailbox/utils/unsubscribe-hint';
import { MEETING_HINT_RE } from '@/features/mailbox/utils/meeting-hint';
import {
  ErrorAlert,
  ReaderArticleSkeleton,
  StaleNotice,
} from '@/features/mailbox/components/mail-shared';
import { useMailDateTimeFormat } from '@/features/mailbox/components/mail-time';
import { MessageActions } from '@/features/mailbox/components/message-actions';
import { ThreadAssignment } from '@/features/mailbox/components/thread-assignment';
import { ThreadNotes } from '@/features/mailbox/components/thread-notes';
import {
  useMailMessage,
  useMailThread,
  useRevealMailMessage,
} from '@/features/mailbox/hooks/use-mailbox';
import type { MailMessage } from '@/features/mailbox/types';
import { extractMagicLoginLink, type MagicLoginLink } from '@/features/mailbox/utils/magic-link';
import { senderMonogram } from '@/features/mailbox/utils/sender-avatar';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const PackageTrackingChip = lazy(
  () => import('@/features/mailbox/components/package-tracking-chip')
);

const MailAttachmentList = lazy(() => import('@/features/mailbox/components/mail-attachment-list'));
const VerificationCodeCard = lazy(
  () => import('@/features/mailbox/components/verification-code-card')
);
const KeyFactsStrip = lazy(() => import('@/features/mailbox/components/key-facts-strip'));
const UnsubscribeChip = lazy(() => import('@/features/mailbox/components/unsubscribe-chip'));
const MeetingJoinButton = lazy(() => import('@/features/mailbox/components/meeting-join-button'));

/** What the reading pane needs to act on the messages it shows. */
export interface ReaderProps {
  mailboxId: number;
  mailboxAddress: string;
  canSend: boolean;
  canOrganize: boolean;
  /** A shared Zmail mailbox, whose conversations can be assigned and closed. */
  shared?: boolean;
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
  /** Opens the next message once the open one was moved out of the view; `onClose` without it. */
  onLeave?: () => void;
  /** `typed` is text the member already wrote for this reply; it goes above the quote. */
  onReply: (message: MailMessage, typed?: string) => void;
  onReplyAll: (message: MailMessage, typed?: string) => void;
  onForward: (message: MailMessage) => void;
}

/**
 * How a reader lays out: `card` in a mailbox's workspace (its own back and previous/next bar, each
 * message under its full headers with its actions), `article` in the unified inbox (§11.0: the pane
 * owns the toolbar; one column with `kicker` under a large subject, each message under its sender's
 * avatar with only its star and mark-unread actions, replies and moves living in the toolbar).
 * Both rule the messages of a thread apart with hairlines.
 */
export interface ReaderLayout {
  variant?: 'card' | 'article';
  /** The line under the subject in the `article` layout. */
  kicker?: string;
}

/** An open message or thread's subject, sized for the layout, and a shared thread's status. */
function ReaderSubject({
  subject,
  layout,
  reader,
  threadId,
}: {
  subject: string;
  layout: ReaderLayout;
  reader: ReaderProps;
  threadId: number;
}) {
  const t = useT('mailbox');
  const meta = reader.shared ? (
    <ThreadAssignment mailboxId={reader.mailboxId} threadId={threadId} canSend={reader.canSend} />
  ) : null;
  if (layout.variant !== 'article') {
    return (
      <>
        <h3 className="text-[22px] leading-7 font-medium tracking-[-0.03em] break-words">{subject || t('list.noSubject')}</h3>
        {meta}
      </>
    );
  }
  // One quiet line under the subject: status, assignee and the mailbox, separated by dots.
  return (
    <header>
      <h2 className="min-w-0 text-[28px] leading-[1.15] font-medium tracking-[-0.03em] text-balance break-words">
        {subject || t('list.noSubject')}
      </h2>
      {meta || layout.kicker ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-text-muted">
          {layout.kicker ? (
            <p className="inline-flex max-w-full min-w-0 items-center gap-1.5">
              <Inbox className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate">{layout.kicker}</span>
            </p>
          ) : null}
          {meta}
        </div>
      ) : null}
    </header>
  );
}

// Fades in when a message replaces the one before it or its skeleton.
const articleClassName = 'enter-fade w-full max-w-[760px] space-y-4 px-5 sm:px-7';

/** The originals of the messages revealed in this reader, by message id. */
type RevealedMessages = ReadonlyMap<number, MailMessage>;

const noneRevealed: RevealedMessages = new Map();

/**
 * The originals a reader has revealed while it shows `owner` (a thread or a message), so the
 * subject above the messages and each message agree. Another row, or reopening this one, starts
 * masked again; the reader stays mounted, so focus on its controls survives moving through rows.
 */
function useRevealedMessages(owner: number) {
  const [state, setState] = useState<{ owner: number; messages: RevealedMessages }>(() => ({
    owner,
    messages: noneRevealed,
  }));
  // A new row drops what the last one revealed, during render, before it can show.
  if (state.owner !== owner) setState({ owner, messages: noneRevealed });
  const revealed = state.owner === owner ? state.messages : noneRevealed;
  const remember = (message: MailMessage) =>
    setState(current =>
      current.owner === owner
        ? { owner, messages: new Map(current.messages).set(message.id, message) }
        : current
    );
  return { revealed, remember };
}

/**
 * A thread opened from a placement view: every message of it outside the trash, oldest first, so
 * the replies in Sent show beside the mail they answer. The newest message is open; the others
 * open on request. The thread is polled with the list, so a new reply appears on its own.
 */
export function ThreadView({
  threadId,
  variant = 'card',
  kicker,
  ...reader
}: ReaderProps & ReaderLayout & { threadId: number }) {
  const t = useT('mailbox');
  const query = useMailThread(useMailOrganizationId(), reader.mailboxId, threadId);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  const [unfolded, setUnfolded] = useState(false);
  const { revealed, remember } = useRevealedMessages(threadId);
  const layout = { variant, kicker };

  return (
    <ReaderState query={query} reader={reader} layout={layout}>
      {(messages: MailMessage[]) => {
        const newest = messages.at(-1);
        if (!newest) return null;
        return (
          <article className={variant === 'article' ? articleClassName : 'space-y-4'}>
            {variant === 'article' ? null : <ReaderToolbar reader={reader} />}
            <ReaderSubject
              subject={(revealed.get(newest.id) ?? newest).subject}
              layout={layout}
              reader={reader}
              threadId={threadId}
            />
            <ol
              aria-label={t('thread.label')}
              className="divide-y divide-dashed divide-border-main border-t border-border-main"
            >
              {messages.map((message, index) => {
                // A long thread keeps its first message and the one before the newest; the ones
                // between fold into a single "N more" line until the reader asks for them.
                const folded = foldedRange(messages.length, unfolded);
                if (folded && index >= folded.from && index <= folded.to) {
                  if (expanded.has(message.id)) return null;
                  return index === folded.from ? (
                    <li key="folded">
                      <FoldedMessages
                        count={folded.to - folded.from + 1}
                        onUnfold={() => setUnfolded(true)}
                      />
                    </li>
                  ) : null;
                }
                return (
                  <li key={message.id}>
                    {message.id === newest.id || expanded.has(message.id) ? (
                      <MessageCard
                        message={message}
                        revealed={revealed.get(message.id) ?? null}
                        onRevealed={remember}
                        reader={reader}
                        variant={variant}
                      />
                    ) : (
                      <CollapsedMessage
                        message={message}
                        onExpand={() => setExpanded(current => new Set(current).add(message.id))}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
            {reader.shared ? (
              <ThreadNotes
                key={`notes-${threadId}`}
                mailboxId={reader.mailboxId}
                threadId={threadId}
                canSend={reader.canSend}
              />
            ) : null}
          </article>
        );
      }}
    </ReaderState>
  );
}

/** One message opened from a view that lists single messages: stars, labels, search, the trash. */
export function MessageDetail({
  messageId,
  variant = 'card',
  kicker,
  ...reader
}: ReaderProps & ReaderLayout & { messageId: number }) {
  const query = useMailMessage(useMailOrganizationId(), reader.mailboxId, messageId);
  const { revealed, remember } = useRevealedMessages(messageId);
  const layout = { variant, kicker };
  return (
    <ReaderState query={query} reader={reader} layout={layout}>
      {(message: MailMessage) => (
        <article className={variant === 'article' ? articleClassName : 'space-y-4'}>
          {variant === 'article' ? null : <ReaderToolbar reader={reader} />}
          <ReaderSubject
            subject={(revealed.get(message.id) ?? message).subject}
            layout={layout}
            reader={reader}
            threadId={message.thread_id}
          />
          <div className="border-t border-border-main">
            <MessageCard
              key={message.id}
              message={message}
              revealed={revealed.get(message.id) ?? null}
              onRevealed={remember}
              reader={reader}
              variant={variant}
            />
          </div>
          {reader.shared ? (
            <ThreadNotes
              key={`notes-${message.thread_id}`}
              mailboxId={reader.mailboxId}
              threadId={message.thread_id}
              canSend={reader.canSend}
            />
          ) : null}
        </article>
      )}
    </ReaderState>
  );
}

function ReaderState<T>({
  query,
  reader,
  layout,
  children,
}: {
  query: { isPending: boolean; error: unknown; data: T | undefined; refetch: () => unknown };
  reader: ReaderProps;
  layout: ReaderLayout;
  children: (data: T) => ReactNode;
}) {
  const t = useT('mailbox');
  const article = layout.variant === 'article';
  if (query.isPending) {
    if (article) return <ReaderArticleSkeleton className={articleClassName} />;
    return (
      <div className="space-y-3">
        <ReaderToolbar reader={reader} />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  // A failed poll keeps the open message on screen; only one that never loaded is an error.
  if (query.data === undefined) {
    return (
      <div className={article ? articleClassName : 'space-y-3'}>
        {article ? null : <ReaderToolbar reader={reader} />}
        <ErrorAlert
          message={t(resolveMailboxErrorKey(query.error))}
          retryLabel={t('actions.retry')}
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }
  // The notice takes its own slot, so the message below keeps its state when it comes and goes.
  return (
    <>
      {query.error ? <StaleNotice message={t('list.refreshFailed')} className="mb-3" /> : null}
      {children(query.data)}
    </>
  );
}

/** Back to the list, and the previous and next row of the list. */
function ReaderToolbar({ reader }: { reader: ReaderProps }) {
  const t = useT('mailbox');
  return (
    <div className="flex items-center gap-1">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        icon={<ArrowLeft className="size-4" />}
        onClick={reader.onClose}
      >
        {t('actions.back')}
      </Button>
      <Button
        type="button"
        isIcon
        size="sm"
        variant="ghost"
        disabled={!reader.onPrevious}
        aria-label={t('message.previous')}
        title={t('message.previous')}
        onClick={reader.onPrevious ?? undefined}
      >
        <ChevronLeft className="size-4" />
      </Button>
      <Button
        type="button"
        isIcon
        size="sm"
        variant="ghost"
        disabled={!reader.onNext}
        aria-label={t('message.next')}
        title={t('message.next')}
        onClick={reader.onNext ?? undefined}
      >
        <ChevronRight className="size-4" />
      </Button>
    </div>
  );
}

/** Marks a message the mailbox sent, so replies stand out in a conversation. */
function SentMark() {
  const t = useT('mailbox');
  return (
    <span className="label-mono shrink-0 border border-border-main px-1 text-text-muted">
      {t('thread.sent')}
    </span>
  );
}

function senderName(message: MailMessage): string {
  return message.from.name || message.from.address;
}

/** The messages of a long thread that fold into one line: all but the first and the last two. */
function foldedRange(count: number, unfolded: boolean): { from: number; to: number } | null {
  if (unfolded || count < 5) return null;
  return { from: 1, to: count - 3 };
}

/** The folded middle of a long thread, as one ruled row with the count. */
function FoldedMessages({ count, onUnfold }: { count: number; onUnfold: () => void }) {
  const t = useT('mailbox');
  return (
    <button
      type="button"
      aria-expanded={false}
      className="dot-grid flex w-full justify-center py-1.5 text-text-muted focus-ring hover:text-text-main"
      onClick={onUnfold}
    >
      <span className="label-mono bg-bg-surface px-3 py-0.5">{t('thread.more', { count })}</span>
    </button>
  );
}

/** A message of a thread that is not open: who, when, and the start of its text. */
function CollapsedMessage({ message, onExpand }: { message: MailMessage; onExpand: () => void }) {
  const t = useT('mailbox');
  const formatter = useMailDateTimeFormat();
  const snippet = message.text_body.replace(/\s+/gu, ' ').trim().slice(0, 160);
  return (
    <button
      type="button"
      aria-expanded={false}
      aria-label={t('thread.expand', { sender: senderName(message) })}
      className="flex w-full items-center gap-3 py-2.5 text-left text-[13.5px] focus-ring hover:bg-row-hover"
      onClick={onExpand}
    >
      {/* Who and the start of what they said on one line, as a mail client lists a thread. */}
      <span className="flex shrink-0 items-center gap-2">
        <span className="max-w-[12rem] truncate font-medium">{senderName(message)}</span>
        {message.direction === 'outbound' ? <SentMark /> : null}
      </span>
      <span className="min-w-0 flex-1 truncate text-text-muted">{snippet}</span>
      <time dateTime={message.created_at} className="label-mono shrink-0 text-text-muted normal-case!">
        {formatter.format(new Date(message.created_at))}
      </time>
    </button>
  );
}

/**
 * An open message: its headers, its actions, its files, and its content. `revealed` is its
 * original once the reader revealed it, kept by the reader so the subject above follows.
 */
function MessageCard({
  message: stored,
  revealed,
  onRevealed,
  reader,
  variant,
}: {
  message: MailMessage;
  revealed: MailMessage | null;
  onRevealed: (message: MailMessage) => void;
  reader: ReaderProps;
  variant: NonNullable<ReaderLayout['variant']>;
}) {
  const t = useT('mailbox');
  const [plainText, setPlainText] = useState(false);
  const reveal = useRevealMailMessage(useMailOrganizationId(), reader.mailboxId);
  const message = revealed?.id === stored.id ? revealed : stored;
  const isMasked = stored.secrets_masked === true && message === stored;
  const magicLink = useMemo(
    () => (isMasked ? null : extractMagicLoginLink(message.html_body, message.text_body)),
    [isMasked, message.html_body, message.text_body]
  );
  // A reader of this mailbox sees the original right away: the API masks codes and sign-in links
  // for AI and listings, and the reveal call (logged server-side) returns them to whoever may read
  // the message. Asked once per message; on failure the masked body stays.
  const revealRequested = useRef<number | null>(null);
  const revealMessage = reveal.mutateAsync;
  useEffect(() => {
    if (!isMasked || revealRequested.current === stored.id) return;
    revealRequested.current = stored.id;
    revealMessage(stored.id)
      .then(onRevealed)
      .catch(() => undefined);
  }, [isMasked, stored.id, revealMessage, onRevealed]);
  const revealing = isMasked && !reveal.isError;
  const hasHtml = message.html_body !== '';
  const hasText = message.text_body !== '';
  const showHtml = hasHtml && !(plainText && hasText);
  const article = variant === 'article';

  return (
    <div className={article ? 'space-y-5 py-5' : 'space-y-4 py-4'}>
      {article ? (
        <SenderLine message={message} reader={reader} />
      ) : (
        <>
          {message.direction === 'outbound' ? <SentMark /> : null}
          <MessageHeaders message={message} reader={reader} />
        </>
      )}

      {message.status === 'failed' ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>
            {message.failure_code
              ? t('message.failed', { code: message.failure_code })
              : t('message.failedUnknown')}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* What was lifted out of the mail, as thin ruled strips that share their lines. The box
          vanishes when none of them found anything. */}
      <div className="divide-y divide-dashed divide-border-main border-y border-border-main *:py-2.5 empty:hidden">
      {!isMasked &&
      VERIFICATION_HINT_RE.test(`${message.subject} ${message.text_body} ${message.html_body}`) ? (
        <Suspense fallback={null}>
          <VerificationCodeCard
            subject={message.subject}
            text={message.text_body}
            html={message.html_body}
          />
        </Suspense>
      ) : null}

      {KEY_FACTS_HINT_RE.test(`${message.subject} ${message.text_body} ${message.html_body}`) ? (
        <Suspense fallback={null}>
          <KeyFactsStrip
            subject={message.subject}
            text={message.text_body}
            html={message.html_body}
          />
        </Suspense>
      ) : null}

      {TRACKING_HINT_RE.test(`${message.subject} ${message.text_body} ${message.html_body}`) ? (
        <Suspense fallback={null}>
          <PackageTrackingChip
            subject={message.subject}
            text={message.text_body}
            html={message.html_body}
          />
        </Suspense>
      ) : null}

      {MEETING_HINT_RE.test(`${message.text_body} ${message.html_body}`) ? (
        <Suspense fallback={null}>
          <MeetingJoinButton text={message.text_body} html={message.html_body} />
        </Suspense>
      ) : null}

      {message.attachments.length > 0 ? (
        <Suspense fallback={null}>
          <MailAttachmentList message={message} />
        </Suspense>
      ) : null}

      {UNSUBSCRIBE_HINT_RE.test(`${message.text_body} ${message.html_body}`) ? (
        <Suspense fallback={null}>
          <UnsubscribeChip text={message.text_body} html={message.html_body} />
        </Suspense>
      ) : null}

      {magicLink ? <MagicLinkBanner key={magicLink.url} link={magicLink} /> : null}
      </div>

      {hasHtml && hasText ? (
        <div role="group" aria-label={t('message.viewLabel')} className="flex text-xs">
          {([false, true] as const).map(plain => (
            <button
              key={String(plain)}
              type="button"
              aria-pressed={showHtml !== plain}
              className={cn(
                'h-7 border border-border-main px-2.5 focus-ring first:rounded-l-md last:-ml-px last:rounded-r-md focus-visible:z-10',
                showHtml !== plain
                  ? 'border-block bg-block text-block-ink'
                  : 'text-text-muted hover:bg-row-hover hover:text-text-main'
              )}
              onClick={() => setPlainText(plain)}
            >
              {t(plain ? 'message.viewText' : 'message.viewHtml')}
            </button>
          ))}
        </div>
      ) : null}

      {revealing ? (
        <Skeleton className="h-40 w-full" />
      ) : showHtml ? (
        <MailHtmlFrame html={message.html_body} title={t('message.htmlTitle')} />
      ) : hasText ? (
        <pre
          className={cn(
            'font-sans break-words whitespace-pre-wrap',
            article ? 'text-[15px] leading-[1.7] text-text-main' : 'text-sm'
          )}
        >
          <LinkifiedText text={message.text_body} />
        </pre>
      ) : (
        <p className="text-sm text-muted-foreground">{t('message.emptyBody')}</p>
      )}
    </div>
  );
}

/** A message's addresses and date, with every action on it: the workspace's card header. */
function MessageHeaders({ message, reader }: { message: MailMessage; reader: ReaderProps }) {
  const t = useT('mailbox');
  const formatter = useMailDateTimeFormat();
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <dl className="grid min-w-0 grow basis-64 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t('message.from')}</dt>
        <dd className="break-words">
          {message.from.name
            ? `${message.from.name} <${message.from.address}>`
            : message.from.address}
        </dd>
        <dt className="text-muted-foreground">{t('message.to')}</dt>
        <dd className="break-words">{message.to.join(', ')}</dd>
        {message.cc.length > 0 ? (
          <>
            <dt className="text-muted-foreground">{t('message.cc')}</dt>
            <dd className="break-words">{message.cc.join(', ')}</dd>
          </>
        ) : null}
        {message.bcc && message.bcc.length > 0 ? (
          <>
            <dt className="text-muted-foreground">{t('message.bcc')}</dt>
            <dd className="break-words">{message.bcc.join(', ')}</dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">{t('message.date')}</dt>
        <dd>
          <time dateTime={message.created_at}>
            {formatter.format(new Date(message.created_at))}
          </time>
        </dd>
      </dl>
      <MessageActions
        message={message}
        mailboxAddress={reader.mailboxAddress}
        canSend={reader.canSend}
        canOrganize={reader.canOrganize}
        onReply={reader.onReply}
        onReplyAll={reader.onReplyAll}
        onForward={reader.onForward}
        onClose={reader.onClose}
        onLeave={reader.onLeave}
      />
    </div>
  );
}

/**
 * The sender above a message in the article layout: a 34px avatar with the monogram, the name and
 * address, the time, then the actions that stay with one message (star, mark unread). Replying
 * and moving belong to the pane's toolbar, so `send` is not passed on.
 */
function SenderLine({ message, reader }: { message: MailMessage; reader: ReaderProps }) {
  const formatter = useMailDateTimeFormat();
  const name = senderName(message);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span
        aria-hidden="true"
        className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-avatar-bg text-[13px] font-medium text-text-subtle"
      >
        {senderMonogram(name)}
      </span>
      {/* The min width keeps the sender readable: in a narrow pane the time and actions wrap below. */}
      <div className="min-w-40 flex-1">
        <p className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">{name}</span>
          {message.direction === 'outbound' ? <SentMark /> : null}
        </p>
        <p className="truncate text-xs text-text-muted">{message.from.address}</p>
        {message.direction === 'outbound' ? <RecipientLines message={message} /> : null}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <time dateTime={message.created_at} className="label-mono text-text-muted normal-case!">
          {formatter.format(new Date(message.created_at))}
        </time>
        <MessageActions
          message={message}
          mailboxAddress={reader.mailboxAddress}
          canSend={false}
          canOrganize={reader.canOrganize}
          onReply={reader.onReply}
          onClose={reader.onClose}
        />
      </div>
    </div>
  );
}

/** Who a sent message went to, under its sender in the article layout. */
function RecipientLines({ message }: { message: MailMessage }) {
  const t = useT('mailbox');
  return (
    <>
      <p className="truncate text-xs text-text-muted">
        {t('thread.recipientsTo', { addresses: message.to.join(', ') })}
      </p>
      {message.cc.length > 0 ? (
        <p className="truncate text-xs text-text-muted">
          {t('thread.recipientsCc', { addresses: message.cc.join(', ') })}
        </p>
      ) : null}
      {message.bcc && message.bcc.length > 0 ? (
        <p className="truncate text-xs text-text-muted">
          {t('thread.recipientsBcc', { addresses: message.bcc.join(', ') })}
        </p>
      ) : null}
    </>
  );
}

/** Quick-copy and open strip surfaced above emails containing a magic login link. */
function MagicLinkBanner({ link }: { link: MagicLoginLink }) {
  const t = useT('mailbox');
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      toast.success(t('message.magicLinkCopied'));
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 2_000);
    } catch {
      setCopied(false);
      toast.error(t('message.magicLinkCopyFailed'));
    }
  };

  return (
    <div
      role="region"
      aria-label={t('message.magicLinkTitle')}
      data-magic-link-banner=""
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2"
    >
      <div className="flex min-w-0 items-center gap-3 text-[13px]">
        <Link2 className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
        <span className="text-text-main">{t('message.magicLinkTitle')}</span>
        <span className="min-w-0 truncate font-mono text-xs text-text-muted">{link.host}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          size="xs"
          variant="outline"
          icon={
            copied ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )
          }
          onClick={() => void handleCopy()}
        >
          {copied ? t('message.magicLinkCopied') : t('message.magicLinkCopy')}
        </Button>
        <Button
          asChild
          size="xs"
          variant="outline"
          icon={<ArrowUpRight className="size-3.5" aria-hidden="true" />}
          iconPosition="right"
        >
          <a href={link.url} target="_blank" rel="noopener noreferrer">
            {t('message.magicLinkOpen')}
          </a>
        </Button>
      </div>
    </div>
  );
}
