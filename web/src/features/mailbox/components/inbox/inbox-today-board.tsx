'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { AiMark } from '@/features/mailbox/components/ai-assist-shared';
import { useInboxMessages, useUpdateInboxMessages } from '@/features/mailbox/hooks/use-inbox';
import type { InboxFilters, InboxItem, MailTriageCategory } from '@/features/mailbox/types';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const DAY_MS = 24 * 60 * 60 * 1000;
const SHOWN = 6;

/**
 * "Today": the inbox's AI landing while nothing is open. Three cards count what needs a reply,
 * what has a deadline, and what is only for information; below, the mail waiting for a reply
 * (longest first), the nearest deadlines, and one line on the rest. Everything comes from the
 * triage results already on the rows; opening an item opens it in the reading pane.
 */
export function InboxTodayBoard({
  organizationId,
  timeZone,
  onOpen,
  onAsk,
}: {
  organizationId: number;
  timeZone: string;
  onOpen: (item: InboxItem) => void;
  onAsk: () => void;
}) {
  const t = useT('mailbox');
  const locale = useLocale();
  const reply = useTriageRows(organizationId, ['reply', 'review'], timeZone);
  const deadline = useTriageRows(organizationId, ['deadline'], timeZone);
  const fyi = useTriageRows(organizationId, ['fyi'], timeZone);
  const markRead = useUpdateInboxMessages(organizationId);
  const [feedback, setFeedback] = useState<'up' | 'down' | null>(null);
  // Read once per render: rows only say how long they waited, not when it was last checked.
  const [now] = useState(() => Date.now());

  const waiting = [...reply.items].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const waitingLong = waiting.filter(item => now - Date.parse(item.created_at) > DAY_MS).length;
  const due = deadline.items
    .filter(item => item.triage?.due_at)
    .sort((a, b) => String(a.triage?.due_at).localeCompare(String(b.triage?.due_at)));
  const dayFormat = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short' });
  const dateFormat = new Intl.DateTimeFormat(locale, { timeZone, month: 'short', day: 'numeric' });
  const nextDue = due[0]?.triage?.due_at;
  const unreadFyi = fyi.items.filter(item => !item.read);
  const senders = [...new Set(fyi.items.map(senderName))].slice(0, 4);

  const markFyiRead = () => {
    const byMailbox = new Map<number, number[]>();
    for (const item of unreadFyi) {
      byMailbox.set(item.mailbox_id, [...(byMailbox.get(item.mailbox_id) ?? []), item.id]);
    }
    for (const [mailboxId, ids] of byMailbox) {
      markRead.mutate(
        { mailboxId, message_ids: ids, read: true },
        {
          onSuccess: () => toast.success(t('assist.today.markedRead')),
          onError: failure => toast.error(t(resolveMailboxErrorKey(failure))),
        }
      );
    }
  };

  return (
    <div className="@container h-full overflow-y-auto" data-today-board="">
      <div className="mx-auto flex max-w-[980px] flex-col gap-5 px-6 py-6 @3xl:px-9">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-[20px] leading-tight font-semibold tracking-[-0.02em]">
            <AiMark className="size-4" />
            {t('assist.today.title')}
          </h2>
          <button
            type="button"
            onClick={onAsk}
            className="flex h-9 w-full max-w-[300px] items-center gap-2 rounded-[10px] px-3 text-[13px] text-text-muted shadow-[0_0_0_1px_rgba(0,0,0,0.1)] transition-colors focus-ring hover:text-text-main dark:shadow-[0_0_0_1px_rgba(255,255,255,0.12)]"
          >
            <AiMark />
            <span className="min-w-0 flex-1 truncate text-left">{t('assist.today.ask')}</span>
            <span className="text-xs">⌘J</span>
          </button>
        </header>
        <p className="-mt-2 text-[13px] text-text-muted">{t('assist.today.intro')}</p>

        <div className="grid grid-cols-1 gap-2 @xs:grid-cols-3 @lg:gap-3">
          <StatCard
            dot="bg-[#C2410C]"
            label={t('assist.today.reply')}
            count={countOf(reply)}
            hint={t('assist.today.replyWaiting', { count: waitingLong })}
            emphasized
          />
          <StatCard
            dot="bg-[#1D4ED8]"
            label={t('assist.today.deadline')}
            count={countOf(deadline)}
            hint={
              nextDue
                ? t('assist.today.deadlineNext', {
                    date: formatDue(nextDue, dateFormat, dayFormat),
                  })
                : t('assist.today.deadlineNone')
            }
          />
          <StatCard
            dot="bg-[#8A8A8F]"
            label={t('assist.today.fyi')}
            count={countOf(fyi)}
            hint={t('assist.today.fyiHint')}
          />
        </div>

        {reply.error || deadline.error || fyi.error ? (
          <p role="alert" className="text-xs text-error">
            {t('assist.today.loadFailed')}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-8 @3xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          <section aria-labelledby="today-reply">
            <div className="flex items-center justify-between pb-2">
              <h3 id="today-reply" className="text-[15px] font-semibold tracking-[-0.015em]">
                {t('assist.today.reply')}
              </h3>
              <span className="text-xs text-text-muted">{t('assist.today.replyOrder')}</span>
            </div>
            {reply.pending ? (
              <RowsSkeleton />
            ) : waiting.length === 0 ? (
              <p className="border-t border-divider py-3 text-[13px] text-text-muted">
                {t('assist.today.emptyReply')}
              </p>
            ) : (
              <ul>
                {waiting.slice(0, SHOWN).map(item => (
                  <li
                    key={item.id}
                    className="flex items-start gap-3 border-t border-divider py-3"
                    data-today-reply=""
                  >
                    <button
                      type="button"
                      onClick={() => onOpen(item)}
                      className="min-w-0 flex-1 rounded-md text-left focus-ring"
                    >
                      <span className="flex items-baseline gap-2 text-[13px]">
                        <span className="truncate font-semibold">{senderName(item)}</span>
                        <span className="shrink-0 text-xs text-text-muted">
                          {item.mailbox_address.split('@')[0]}@
                        </span>
                        <span
                          className={cn(
                            'ml-auto shrink-0 text-xs',
                            now - Date.parse(item.created_at) > DAY_MS
                              ? 'text-[#B42318]'
                              : 'text-text-muted'
                          )}
                        >
                          {ago(item.created_at, now, locale)}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-[13px] font-medium">
                        {item.subject}
                      </span>
                      {item.triage?.reason ? (
                        <span className="mt-1 flex items-center gap-1.5 text-xs text-[#4A4458] dark:text-text-subtle">
                          <AiMark className="size-3 shrink-0" />
                          <span className="truncate">{item.triage.reason}</span>
                        </span>
                      ) : null}
                    </button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      icon={<AiMark className="size-3" />}
                      className="hidden shrink-0 @sm:inline-flex"
                      onClick={() => onOpen(item)}
                    >
                      {t('assist.today.draft')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="flex flex-col gap-6">
            <section aria-labelledby="today-due">
              <h3 id="today-due" className="pb-2 text-[15px] font-semibold tracking-[-0.015em]">
                {t('assist.today.deadline')}
              </h3>
              {deadline.pending ? (
                <RowsSkeleton count={2} />
              ) : due.length === 0 ? (
                <p className="border-t border-divider py-3 text-[13px] text-text-muted">
                  {t('assist.today.emptyDue')}
                </p>
              ) : (
                <ul>
                  {due.slice(0, 4).map(item => {
                    const at = new Date(String(item.triage?.due_at));
                    return (
                      <li key={item.id} className="border-t border-divider">
                        <button
                          type="button"
                          onClick={() => onOpen(item)}
                          className="flex w-full items-center gap-3.5 rounded-md py-3 text-left focus-ring"
                        >
                          <span className="w-11 shrink-0 text-center leading-none">
                            <span className="block text-[11px] font-medium text-[#1F4B99] dark:text-[#93B4F0]">
                              {dayFormat.format(at)}
                            </span>
                            <span className="mt-1 block text-[20px] font-semibold tracking-[-0.02em]">
                              {new Intl.DateTimeFormat(locale, { timeZone, day: 'numeric' })
                                .format(at)
                                .replace(/\D/gu, '')}
                            </span>
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium">
                              {item.triage?.reason || item.subject}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-text-muted">
                              {senderName(item)} · {item.mailbox_address.split('@')[0]}@
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {fyi.items.length > 0 ? (
              <section
                aria-labelledby="today-fyi"
                className="rounded-[14px] bg-[#F5F3FF] px-4 py-3.5 text-[#3B3548] dark:bg-white/[0.04] dark:text-text-main"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 id="today-fyi" className="flex items-center gap-1.5 text-sm font-semibold">
                    <AiMark />
                    {t('assist.today.fyi')} · {countOf(fyi)}
                  </h3>
                  {unreadFyi.length > 0 ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={markRead.isPending}
                      onClick={markFyiRead}
                    >
                      {t('assist.today.markAllRead')}
                    </Button>
                  ) : null}
                </div>
                {senders.length > 0 ? (
                  <p className="mt-2.5 text-[13px] leading-5">
                    {t('assist.today.fyiSummary', {
                      senders: senders.join(locale.startsWith('zh') ? '、' : ', '),
                    })}
                  </p>
                ) : null}
                <div className="mt-2 flex items-center gap-1 text-xs text-text-muted">
                  {feedback ? t('assist.summary.thanks') : t('assist.summary.feedback')}
                  {(['up', 'down'] as const).map(value => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={feedback === value}
                      aria-label={
                        value === 'up'
                          ? t('assist.summary.helpful')
                          : t('assist.summary.notHelpful')
                      }
                      onClick={() => setFeedback(value)}
                      className={cn(
                        'inline-flex size-6 items-center justify-center rounded-md focus-ring hover:bg-white/70 dark:hover:bg-white/10',
                        feedback === value && 'bg-white/80 dark:bg-white/10'
                      )}
                    >
                      {value === 'up' ? (
                        <ThumbsUp className="size-3.5" />
                      ) : (
                        <ThumbsDown className="size-3.5" />
                      )}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            <p className="text-xs leading-5 text-text-muted">{t('assist.today.footer')}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function useTriageRows(organizationId: number, triage: MailTriageCategory[], tz: string) {
  const filters: InboxFilters = { view: 'all', triage, tz };
  const query = useInboxMessages(organizationId, filters);
  return {
    items: query.data?.pages.flatMap(page => page.items) ?? [],
    more: query.hasNextPage,
    pending: query.isPending,
    error: query.error,
  };
}

/** What a card counts: the rows its list holds, with "+" when more pages wait. */
function countOf(rows: { items: InboxItem[]; more: boolean; pending: boolean }): string {
  if (rows.pending) return '–';
  return rows.more ? `${rows.items.length}+` : String(rows.items.length);
}

function StatCard({
  dot,
  label,
  count,
  hint,
  emphasized = false,
}: {
  dot: string;
  label: string;
  count: string;
  hint: string;
  emphasized?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1 rounded-[14px] px-3 py-3 @lg:gap-1.5 @lg:px-4 @lg:py-3.5',
        emphasized ? 'ring-[1.5px] ring-text-main' : 'bg-[#F7F7F8] dark:bg-white/[0.04]'
      )}
      data-today-stat=""
    >
      <span className="flex min-w-0 items-center gap-1.5 truncate text-[12.5px] font-medium @lg:gap-2 @lg:text-[13px]">
        <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', dot)} />
        {label}
      </span>
      <span className="text-[22px] leading-7 font-semibold @lg:text-[28px] @lg:leading-9 tracking-[-0.03em] tabular-nums">
        {count}
      </span>
      <span className="truncate text-xs text-text-muted">{hint}</span>
    </div>
  );
}

function RowsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-3 border-t border-divider pt-3">
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} className="h-10 w-full" />
      ))}
    </div>
  );
}

function senderName(item: InboxItem): string {
  return item.from.name || item.from.address.split('@')[0] || item.from.address;
}

function formatDue(raw: string, date: Intl.DateTimeFormat, day: Intl.DateTimeFormat): string {
  const at = new Date(raw);
  return `${date.format(at)} ${day.format(at)}`;
}

function ago(createdAt: string, now: number, locale: string): string {
  const minutes = Math.max(1, Math.round((now - Date.parse(createdAt)) / 60_000));
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'narrow' });
  if (minutes < 60) return format.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (hours < 24) return format.format(-hours, 'hour');
  return format.format(-Math.round(hours / 24), 'day');
}
