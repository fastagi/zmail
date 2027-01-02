'use client';

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import {
  Archive,
  Clock,
  ExternalLink,
  Inbox,
  Mail,
  MailOpen,
  RefreshCw,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import {
  canArchiveInboxItem,
  canDeleteInboxItem,
  canSnoozeInboxItem,
  type InboxQuickAction,
} from '@/features/mailbox/components/inbox/use-inbox-actions';
import { SnoozeMenu } from '@/features/mailbox/components/snooze-menu';
import { InboxSearchBar } from '@/features/mailbox/components/inbox-search-bar';
import { TriageReasonLine } from '@/features/mailbox/components/inbox-triage-reason';
import { CopyAddressButton } from '@/features/mailbox/components/copy-address-button';
import { LabelDot } from '@/features/mailbox/components/mailbox-sidebar';
import { AttachmentIndicator } from '@/features/mailbox/components/mail-attachments';
import { knownTimeZone } from '@/features/mailbox/components/mail-shared';
import { rowUnread } from '@/features/mailbox/components/message-rows';
import { INBOX_ASSIGNMENTS, INBOX_DATE_RANGES } from '@/features/mailbox/schemas';
import type {
  InboxAssignment,
  InboxItem,
  InboxPage,
  InboxView,
  MailRole,
} from '@/features/mailbox/types';
import { displayExternalProviderLabel } from '@/features/mailbox/utils/external-mail';
import { senderMonogram } from '@/features/mailbox/utils/sender-avatar';

import { useAskedRefresh } from '@/features/mailbox/hooks/use-asked-refresh';
import { useT } from '@/i18n';
import { cn } from '@/utils';

type ListTab = 'all' | 'unread' | 'attachments' | InboxAssignment;
type DateRange = (typeof INBOX_DATE_RANGES)[number];

/** How far below the visible rows the next page starts loading. */
const loadAheadMargin = '240px';

/**
 * The time of a row in the inbox's zone: `HH:mm` for today, the month and day for this year, the
 * full date before that.
 */
function useRowTime(zone: string): (iso: string) => string {
  const locale = useLocale();
  return useMemo(() => {
    const timeZone = knownTimeZone(zone);
    const time = new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone,
    });
    const day = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone });
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone });
    // `YYYY-MM-DD` of the zone's calendar, to compare days and years.
    const calendar = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone,
    });
    return (iso: string) => {
      const then = new Date(iso);
      const thenDay = calendar.format(then);
      const today = calendar.format(new Date());
      if (thenDay === today) return time.format(then);
      return thenDay.slice(0, 4) === today.slice(0, 4) ? day.format(then) : date.format(then);
    };
  }, [locale, zone]);
}

/**
 * The head of the unified inbox list (§11.0, §11.5): the title, which opens the views, with the
 * quiet actions; which mailboxes are listed, with the way out of a narrowed list (back to every
 * mailbox, or into that mailbox's own workspace); the search line; and the tabs. The last two are
 * joined cells from edge to edge. `unreadCount` is shown on the Unread tab when the counts know it
 * for this listing.
 */
export function InboxListHeader({
  title,
  scope,
  actions,
  narrowedTo = null,
  copyAddress = null,
  unread,
  unreadCount,
  onUnreadChange,
  attachments = false,
  onAttachmentsChange,
  assignment = null,
  onAssignmentChange,
  dateRange = null,
  onDateRangeChange,
  q,
  onSearch,
  mailboxHref = null,
  onClearMailbox,
  searchRef,
  onRefresh,
  refreshing,
  copilotOpen = false,
  onToggleCopilot,
}: {
  onRefresh: () => void;
  refreshing: boolean;
  copilotOpen?: boolean;
  onToggleCopilot?: () => void;
  /** The title, or the menu that is also the title. */
  title: ReactNode;
  /** The menu that says which mailboxes are listed. */
  scope?: ReactNode;
  /** Compose, after the quiet actions. */
  actions?: ReactNode;
  /** The mailbox or role the list is narrowed to; shown when there is no `scope` to say it. */
  narrowedTo?: string | null;
  copyAddress?: string | null;
  unread: boolean;
  unreadCount?: number;
  onUnreadChange: (unread: boolean) => void;
  /** The With attachments tab, shown when `onAttachmentsChange` is given. */
  attachments?: boolean;
  onAttachmentsChange?: (attachments: boolean) => void;
  /** The assignment tabs of shared conversations, shown when `onAssignmentChange` is given. */
  assignment?: InboxAssignment | null;
  onAssignmentChange?: (assignment: InboxAssignment | null) => void;
  /** How far back the list reaches; the date menu shows when `onDateRangeChange` is given. */
  dateRange?: DateRange | null;
  onDateRangeChange?: (range: DateRange | null) => void;
  q: string;
  onSearch: (q: string) => void;
  mailboxHref?: string | null;
  onClearMailbox?: () => void;
  /** The search field, which `/` focuses. */
  searchRef?: Ref<HTMLInputElement>;
}) {
  const t = useT('mailbox');
  const manual = useAskedRefresh(refreshing, onRefresh);
  const selectTab = (value: ListTab) => {
    if (value === 'attachments') onAttachmentsChange?.(true);
    else if (value === 'unread') onUnreadChange(true);
    else if (value !== 'all') onAssignmentChange?.(value);
    else if (assignment) onAssignmentChange?.(null);
    else if (attachments) onAttachmentsChange?.(false);
    else onUnreadChange(false);
  };
  const current: ListTab = assignment ?? (attachments ? 'attachments' : unread ? 'unread' : 'all');
  const tab = (value: ListTab, label: string, count?: number) => (
    <button
      type="button"
      role="tab"
      aria-selected={current === value}
      className={cn(
        'h-9 shrink-0 border-r border-border-main px-3.5 text-[13px] whitespace-nowrap focus-ring first:pl-4 focus-visible:-outline-offset-2! motion-reduce:transition-none sm:first:pl-5',
        current === value
          ? 'bg-block font-medium text-block-ink focus-visible:outline-block-ink!'
          : 'text-text-muted hover:bg-row-hover hover:text-text-main'
      )}
      onClick={() => selectTab(value)}
    >
      {label}
      {count ? (
        <>
          {' '}
          <span className={cn('label-mono ml-0.5', current !== value && 'text-brand')}>
            {count}
          </span>
        </>
      ) : null}
    </button>
  );
  const narrowed = Boolean(copyAddress || mailboxHref || onClearMailbox);

  return (
    <div className="shrink-0">
      <div className="px-4 pt-4 pb-3 sm:px-5">
        <div className="flex min-w-0 items-center justify-between gap-2">
          {typeof title === 'string' ? (
            <h1 className="min-w-0 truncate text-[26px] leading-tight font-medium tracking-[-0.03em]">
              {title}
            </h1>
          ) : (
            title
          )}
          <div className="flex shrink-0 items-center gap-0.5">
            {onToggleCopilot ? (
              <Button
                type="button"
                isIcon
                size="sm"
                variant={copilotOpen ? 'secondary' : 'ghost'}
                data-copilot-toggle=""
                aria-pressed={copilotOpen}
                aria-label={t('copilot.headerButtonAria')}
                title={`${t('copilot.headerButton')} (⌘J)`}
                onClick={onToggleCopilot}
              >
                <Sparkles className="size-4" aria-hidden="true" />
              </Button>
            ) : null}
            <Button
              type="button"
              isIcon
              size="sm"
              variant="ghost"
              aria-label={t('actions.refresh')}
              title={t('actions.refresh')}
              aria-busy={manual.spinning}
              disabled={manual.spinning}
              onClick={manual.refresh}
            >
              <RefreshCw className={cn('size-4', manual.spinning && 'motion-safe:animate-spin')} />
            </Button>
            {actions}
          </div>
        </div>
        {scope || narrowed ? (
          <div className="mt-0.5 flex h-7 min-w-0 items-center gap-0.5 text-[13px]">
            {scope ?? <span className="min-w-0 truncate font-medium">{narrowedTo}</span>}
            {copyAddress ? (
              <CopyAddressButton
                address={copyAddress}
                label={t('inbox.copyAddress', { address: copyAddress })}
                copiedLabel={t('inbox.addressCopied', { address: copyAddress })}
                failedLabel={t('inbox.copyAddressFailed')}
                size="xs"
              />
            ) : null}
            {mailboxHref ? (
              <Button asChild size="xs" isIcon variant="ghost">
                <Link
                  href={mailboxHref}
                  aria-label={t('inbox.openInMailbox')}
                  title={t('inbox.openInMailbox')}
                >
                  <ExternalLink className="size-3.5" />
                </Link>
              </Button>
            ) : null}
            {onClearMailbox ? (
              <Button
                type="button"
                isIcon
                size="xs"
                variant="ghost"
                aria-label={t('inbox.clearMailbox')}
                title={t('inbox.clearMailbox')}
                onClick={onClearMailbox}
              >
                <X className="size-3.5" />
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      <InboxSearchBar
        q={q}
        onSearch={onSearch}
        onUnreadChange={onUnreadChange}
        onAttachmentsChange={onAttachmentsChange}
        dateRange={dateRange}
        onDateRangeChange={onDateRangeChange}
        searchRef={searchRef}
      />
      <div
        role="tablist"
        aria-label={t('inbox.tabs.label')}
        className="flex overflow-x-auto border-y border-border-main [scrollbar-width:none]"
      >
        {tab('all', t('inbox.tabs.all'))}
        {tab('unread', t('inbox.tabs.unread'), unreadCount)}
        {onAttachmentsChange ? tab('attachments', t('inbox.tabs.attachments')) : null}
        {onAssignmentChange
          ? INBOX_ASSIGNMENTS.map(value => (
              <Fragment key={value}>{tab(value, t(`inbox.tabs.${value}`))}</Fragment>
            ))
          : null}
      </div>
    </div>
  );
}

/**
 * The rows of the unified inbox, newest first, across every loaded page, as a listbox whose
 * options are the rows (§11.0 row anatomy): an unread dot in the margin (with heavier text, so
 * unread never rests on color alone), the sender, the thread size, the mailbox's role tag, the `E` `#` caps on hover
 * where the mailbox may send, the time, then the subject and the snippet. The open row is the
 * selected option. The next page loads as the end of the list comes near, and stops once the
 * last page says there is no more.
 */
export function InboxList({
  label,
  pages,
  roles = null,
  showMailbox = false,
  sendable,
  view = 'all',
  timeZone,
  selectedId,
  onOpen,
  onFilterMailbox,
  onLoadMore,
  hasMore,
  loadingMore = false,
  onQuickAction,
  onSnooze,
  checkedIds,
  onToggleSelect,
}: {
  /** The listbox's name: the list's title. */
  label: string;
  pages: readonly InboxPage[];
  /** The roles by id, which color the rows' mailbox labels. */
  roles?: ReadonlyMap<number, MailRole> | null;
  /** Whether rows name the mailbox that received them: off for a list of one mailbox. */
  showMailbox?: boolean;
  /** The mailboxes that may send, whose rows allow archive and delete actions. */
  sendable: ReadonlySet<number>;
  /** Active inbox view, used to hide Archive on Sent mail. */
  view?: InboxView;
  /** The inbox's zone, in which each row's time is shown. */
  timeZone: string;
  selectedId: number | null;
  onOpen: (item: InboxItem) => void;
  onFilterMailbox: (id: number) => void;
  onLoadMore: () => void;
  hasMore: boolean;
  loadingMore?: boolean;
  /** Optional Gmail-style hover quick action handler. */
  onQuickAction?: (item: InboxItem, action: InboxQuickAction) => void;
  /** Optional Gmail-style Snooze / Unsnooze handler. */
  onSnooze?: (item: InboxItem, snoozedUntil: string | null) => void;
  /** Optional multi-select checked row IDs. */
  checkedIds?: ReadonlySet<number>;
  /** Optional toggle callback for multi-select checkboxes. */
  onToggleSelect?: (id: number) => void;
}) {
  const t = useT('mailbox');
  const rowTime = useRowTime(timeZone);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const pageCount = pages.length;
  const hasQuickActions = onQuickAction !== undefined || onSnooze !== undefined;
  const selectable = checkedIds !== undefined && onToggleSelect !== undefined;
  const hasChecked = selectable && checkedIds.size > 0;
  const [snoozeOpenId, setSnoozeOpenId] = useState<number | null>(null);

  // Observed again after every page, so a short page that leaves the end in view loads the next.
  useEffect(() => {
    const target = sentinel.current;
    if (!hasMore || !target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) onLoadMore();
      },
      { rootMargin: loadAheadMargin }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, onLoadMore, pageCount]);

  // The row the keyboard moved to comes into view.
  const list = useRef<HTMLUListElement | null>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedId]);

  const items = pages.flatMap(page => page.items);
  // The row last open, and where it stood, so closing it gives the focus back to the list.
  const [lastOpen, setLastOpen] = useState<{ id: number; index: number } | null>(null);
  const selectedIndex = items.findIndex(item => item.id === selectedId);
  if (selectedIndex >= 0 && (lastOpen?.id !== selectedId || lastOpen.index !== selectedIndex)) {
    setLastOpen({ id: items[selectedIndex].id, index: selectedIndex });
  }
  // Without an open row, the last open one (or, once it left the list, the row now in its place)
  // is the one Tab reaches.
  const resting =
    lastOpen === null
      ? undefined
      : (items.find(item => item.id === lastOpen.id) ??
        items[Math.min(lastOpen.index, items.length - 1)]);
  const focusable = selectedIndex >= 0 ? selectedId : (resting?.id ?? items[0]?.id ?? null);

  // Closing the open mail returns the focus to its row when the focus went with the mail.
  const wasOpen = useRef(selectedId);
  useEffect(() => {
    const closed = wasOpen.current !== null && selectedId === null;
    wasOpen.current = selectedId;
    if (!closed || focusable === null) return;
    const active = document.activeElement;
    const lost =
      active === null || active === document.body || active.closest('[data-reading-pane]') !== null;
    if (!lost) return;
    list.current?.querySelector<HTMLElement>(`[data-row-id="${String(focusable)}"]`)?.focus();
  }, [selectedId, focusable]);
  /** Enter and Space open the focused row; the arrow keys move between rows. */
  const keyDown = (event: KeyboardEvent<HTMLDivElement>, item: InboxItem) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpen(item);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const sibling =
      event.key === 'ArrowDown'
        ? event.currentTarget.parentElement?.nextElementSibling
        : event.currentTarget.parentElement?.previousElementSibling;
    sibling?.querySelector<HTMLElement>('[data-row-id]')?.focus();
  };

  return (
    <div>
      <ul ref={list} role="listbox" aria-label={label}>
        {items.map(item => {
          const unread = rowUnread(item);
          const starred = item.thread?.starred ?? item.starred;
          const selected = item.id === selectedId;
          const checked = selectable && checkedIds.has(item.id);
          const count = item.thread?.message_count ?? 1;
          const role = item.role_id === null ? undefined : roles?.get(item.role_id);
          const senderLabel = item.from.name || item.from.address;
          const subject = item.subject || t('list.noSubject');
          const canArchive =
            onQuickAction !== undefined && canArchiveInboxItem(item, sendable, view);
          const canDelete = onQuickAction !== undefined && canDeleteInboxItem(item, sendable);
          const canSnooze = onSnooze !== undefined && canSnoozeInboxItem(item, sendable, view);
          const snoozeOpen = snoozeOpenId === item.id;
          return (
            <li key={item.id} role="presentation" className="group/row relative min-w-0 border-b border-dashed border-border-main"
            >
              <div
                role="option"
                data-row-id={item.id}
                data-checked={checked || undefined}
                aria-selected={selected}
                tabIndex={item.id === focusable ? 0 : -1}
                className={cn(
                  'tint relative flex cursor-pointer items-start gap-3 overflow-hidden py-2.5 pr-4 pl-4 focus-ring focus-visible:-outline-offset-2! motion-reduce:transition-none sm:pr-5 sm:pl-5',
                  showMailbox && 'pb-7',
                  // The open row keeps a mark at its edge, so it is told from a hovered one.
                  selected &&
                    'before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-block',
                  checked
                    ? 'bg-brand-subtle'
                    : selected
                      ? 'bg-row-selected'
                      : 'hover:bg-row-hover'
                )}
                onClick={() => onOpen(item)}
                onKeyDown={event => keyDown(event, item)}
              >
                {unread ? (
                  <span
                    aria-hidden="true"
                    data-unread-dot=""
                    className="absolute top-[23px] left-[5px] size-1.5 rounded-full bg-brand sm:left-[7px]"
                  />
                ) : null}
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-medium text-text-subtle select-none transition-opacity duration-[120ms] motion-reduce:transition-none',
                    // On the open row's grey the usual fill would vanish.
                    selected && !checked ? 'bg-bg-surface' : 'bg-avatar-bg',
                    selectable &&
                      (hasChecked
                        ? 'opacity-0'
                        : 'group-has-[[data-avatar-select]:hover]/row:opacity-0 group-has-[[data-avatar-select]:focus-within]/row:opacity-0')
                  )}
                >
                  {senderMonogram(senderLabel)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5">
                    {unread ? <span className="sr-only">{t('list.unread')}</span> : null}
                    <span
                      className={cn(
                        'min-w-0 truncate text-[13.5px] leading-snug',
                        unread ? 'font-semibold text-text-main' : 'text-text-subtle'
                      )}
                    >
                      {senderLabel}
                    </span>
                    {count > 1 ? (
                      <span className="label-mono shrink-0 text-text-muted">
                        {t('inbox.threadCount', { count })}
                      </span>
                    ) : null}
                    {item.source && item.source !== 'zmail' ? (
                      <span
                        data-source={item.source}
                        title={t('inbox.sourceTitle', {
                          name: displayExternalProviderLabel(item.source, item.mailbox_address),
                        })}
                        className="shrink-0 text-[11.5px] text-text-faint"
                      >
                        {displayExternalProviderLabel(item.source, item.mailbox_address)}
                      </span>
                    ) : null}
                    {role ? (
                      <span className="flex min-w-0 shrink items-center gap-1 text-[11.5px] text-text-faint">
                        <LabelDot color={role.color} className="size-1.5" />
                        <span className="truncate">{role.name}</span>
                      </span>
                    ) : null}
                    <span className="flex-1" />
                    {starred ? (
                      <Star
                        aria-hidden="true"
                        className={cn(
                          'size-3 shrink-0 fill-current text-warning',
                          hasQuickActions &&
                            'transition-opacity duration-[120ms] group-focus-within/row:opacity-0 group-hover/row:opacity-0 motion-reduce:transition-none',
                          snoozeOpen && 'opacity-0'
                        )}
                      />
                    ) : null}
                    <time
                      dateTime={item.created_at}
                      className={cn(
                        'label-mono shrink-0 text-text-muted tabular-nums',
                        hasQuickActions &&
                          'transition-opacity duration-[120ms] group-focus-within/row:opacity-0 group-hover/row:opacity-0 motion-reduce:transition-none',
                        snoozeOpen && 'opacity-0'
                      )}
                    >
                      {rowTime(item.created_at)}
                    </time>
                  </span>
                  {/* Subject and snippet share one line, as in a mail client's list, so a screen
                      holds about twice the rows. */}
                  <span className="mt-0.5 block truncate leading-snug">
                    {item.attachment_count > 0 ? (
                      <>
                        <AttachmentIndicator count={item.attachment_count} />{' '}
                      </>
                    ) : null}
                    <span className={unread ? 'font-medium text-text-main' : 'text-text-subtle'}>
                      {subject}
                    </span>
                    {item.snippet ? (
                      <>
                        <span aria-hidden="true" className="text-text-faint">
                          {' — '}
                        </span>
                        <span className="text-[12.5px] text-text-muted">{item.snippet}</span>
                      </>
                    ) : null}
                  </span>
                  {view === 'snoozed' && item.snoozed_until ? (
                    <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-warning">
                      <Clock className="size-3 shrink-0" aria-hidden="true" />
                      <span>
                        {t('inbox.snooze.untilBadge', { time: rowTime(item.snoozed_until) })}
                      </span>
                    </span>
                  ) : null}
                  {item.triage ? <TriageReasonLine triage={item.triage} /> : null}
                </span>
              </div>
              {selectable ? (
                <span
                  data-avatar-select=""
                  onClick={event => {
                    event.stopPropagation();
                    if (event.target === event.currentTarget) onToggleSelect(item.id);
                  }}
                  className={cn(
                    'absolute top-3 left-4 z-10 flex size-7 cursor-pointer items-center justify-center transition-opacity sm:left-5 duration-[120ms] motion-reduce:transition-none',
                    hasChecked
                      ? 'opacity-100'
                      : 'opacity-0 hover:opacity-100 focus-within:opacity-100'
                  )}
                >
                  <Checkbox
                    aria-label={t('list.select', { subject })}
                    checked={checked}
                    onCheckedChange={() => onToggleSelect(item.id)}
                    onClick={event => event.stopPropagation()}
                  />
                </span>
              ) : null}
              {hasQuickActions ? (
                <div
                  role="group"
                  aria-label={t('inbox.quickActions.label', { subject })}
                  onClick={event => event.stopPropagation()}
                  className={cn(
                    'absolute top-1.5 right-3 z-10 flex items-center gap-0.5 pl-1 opacity-0 sm:right-4 transition-opacity duration-[120ms] group-focus-within/row:opacity-100 group-hover/row:opacity-100 motion-reduce:transition-none',
                    // Over the row's own fill, so a long sender does not show through.
                    checked
                      ? 'bg-brand-subtle'
                      : selected
                        ? 'bg-row-selected'
                        : 'bg-bg-surface group-hover/row:bg-row-hover',
                    snoozeOpen && 'opacity-100'
                  )}
                >
                  {onQuickAction ? (
                    <>
                      <RowQuickAction
                        label={t(starred ? 'list.unstarRow' : 'list.starRow', { subject })}
                        tooltip={t(starred ? 'list.unstar' : 'list.star')}
                        pressed={starred}
                        className={starred ? 'text-warning hover:text-warning' : undefined}
                        onClick={() => onQuickAction(item, 'star')}
                      >
                        <Star className={cn('size-3.5', starred && 'fill-current')} />
                      </RowQuickAction>
                      <RowQuickAction
                        label={t(unread ? 'list.markRowRead' : 'list.markRowUnread', { subject })}
                        tooltip={t(unread ? 'actions.markRead' : 'actions.markUnread')}
                        onClick={() => onQuickAction(item, 'toggleRead')}
                      >
                        {unread ? <MailOpen className="size-3.5" /> : <Mail className="size-3.5" />}
                      </RowQuickAction>
                    </>
                  ) : null}
                  {canSnooze ? (
                    <SnoozeMenu
                      label={t('list.snoozeRow', { subject })}
                      tooltip={t('actions.snooze')}
                      timeZone={timeZone}
                      isSnoozed={view === 'snoozed' || Boolean(item.snoozed_until)}
                      onOpenChange={open =>
                        setSnoozeOpenId(current =>
                          open ? item.id : current === item.id ? null : current
                        )
                      }
                      onSnooze={iso => onSnooze(item, iso)}
                      onUnsnooze={() => onSnooze(item, null)}
                    />
                  ) : null}
                  {canArchive ? (
                    <RowQuickAction
                      label={t('list.archiveRow', { subject })}
                      tooltip={t('actions.archive')}
                      onClick={() => onQuickAction(item, 'archive')}
                    >
                      <Archive className="size-3.5" />
                    </RowQuickAction>
                  ) : null}
                  {canDelete ? (
                    <RowQuickAction
                      label={t('list.deleteRow', { subject })}
                      tooltip={t('actions.delete')}
                      onClick={() => onQuickAction(item, 'trash')}
                    >
                      <Trash2 className="size-3.5" />
                    </RowQuickAction>
                  ) : null}
                </div>
              ) : null}
              {showMailbox && (
                <button
                  type="button"
                  title={t('inbox.filterMailbox', { address: item.mailbox_address })}
                  aria-label={t('inbox.filterMailbox', { address: item.mailbox_address })}
                  onClick={() => onFilterMailbox(item.mailbox_id)}
                  className="absolute bottom-1.5 left-[52px] inline-flex h-5 max-w-[calc(100%-4.5rem)] items-center gap-1 rounded-md px-1 text-[11.5px] text-text-muted focus-ring hover:text-brand focus-visible:text-brand sm:left-14"
                >
                  <Inbox className="size-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.mailbox_address}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {hasMore ? (
        <div
          ref={sentinel}
          data-list-end=""
          className="label-mono px-3 py-3 text-center text-text-muted"
        >
          {loadingMore ? t('inbox.loadingMore') : null}
        </div>
      ) : null}
    </div>
  );
}

/** One icon button inside a row's hover quick-action cluster. */
function RowQuickAction({
  label,
  tooltip,
  pressed,
  className,
  onClick,
  children,
}: {
  label: string;
  tooltip: string;
  pressed?: boolean;
  className?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      isIcon
      size="xs"
      variant="ghost"
      aria-label={label}
      aria-pressed={pressed}
      title={tooltip}
      className={cn('size-6 text-text-muted hover:bg-bg-surface hover:text-text-main', className)}
      onClick={event => {
        event.stopPropagation();
        onClick();
      }}
    >
      {children}
    </Button>
  );
}

/** One line of a row, at the row's line height, so the skeleton rows match the rows. */
function SkeletonLine({ className }: { className: string }) {
  return (
    <span className="flex h-[19.5px] items-center">
      <Skeleton className={cn('h-3', className)} />
    </span>
  );
}

/**
 * The rows of the unified inbox while they load, in the rows' own anatomy and size: the sender
 * line with its time, then the subject and snippet on one line. The list keeps its height when
 * the rows arrive.
 */
export function InboxListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-hidden="true" data-list-skeleton="">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-start gap-3 border-b border-dashed border-border-main px-4 py-2.5 sm:px-5"
        >
          <Skeleton className="mt-0.5 size-7 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <SkeletonLine className="w-28" />
              <span className="flex-1" />
              <SkeletonLine className="w-9" />
            </span>
            <span className="mt-0.5 block">
              <SkeletonLine className="w-11/12" />
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The head of the list while the page loads: the title, the search field, the tabs. */
export function InboxListHeaderSkeleton() {
  return (
    <div aria-hidden="true" className="shrink-0">
      <div className="px-4 pt-4 pb-3 sm:px-5">
        <Skeleton className="h-[33px] w-32" />
        <Skeleton className="mt-1.5 h-[22px] w-40" />
      </div>
      <div className="h-10 border-t border-border-main" />
      <div className="h-[38px] border-y border-border-main" />
    </div>
  );
}
