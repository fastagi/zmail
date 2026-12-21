'use client';

import {
  Archive,
  CalendarDays,
  ChevronDown,
  Clock,
  FileText,
  Inbox,
  Keyboard,
  Send,
  Sparkles,
  Star,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { pickerRowClass } from '@/features/mailbox/components/inbox-mailbox-picker';
import { useChoicePopover } from '@/features/mailbox/hooks/use-choice-popover';
import type { InboxCounts, InboxView } from '@/features/mailbox/types';
import { useT } from '@/i18n';

const viewIcons = {
  all: Inbox,
  today: CalendarDays,
  pending: Star,
  snoozed: Clock,
  sent: Send,
  archive: Archive,
} as const satisfies Record<InboxView, unknown>;

const viewOrder: readonly InboxView[] = ['all', 'today', 'pending', 'snoozed', 'sent', 'archive'];

export interface InboxViewMenuProps {
  /** What the list shows, as the page's title. */
  title: string;
  view: InboxView;
  views: InboxCounts['views'] | undefined;
  onView: (view: InboxView) => void;
  /** The caller's saved drafts: how many, and opening their list; null when none may send. */
  drafts: { count: number | undefined; onOpen: () => void } | null;
  /** Opens the daily briefing. */
  onBriefing: () => void;
  /** Opens the keyboard shortcut help. */
  onShortcuts: () => void;
}

/**
 * The inbox's title, which opens its views with the caller's counts: the inbox emphasized by its
 * unread number, Sent without one but with a "queued" badge while mail waits for the send limit.
 * Below them, the briefing and the keyboard help.
 */
export function InboxViewMenu({
  title,
  view,
  views,
  onView,
  drafts,
  onBriefing,
  onShortcuts,
}: InboxViewMenuProps) {
  const t = useT('mailbox');
  const { open, onOpenChange, triggerRef, choose, onCloseAutoFocus } = useChoicePopover();
  const choosing = (action: () => void) => () => {
    choose();
    action();
  };
  const numbers: Partial<Record<InboxView, number>> = {
    all: views?.all_unread,
    today: views?.today,
    pending: views?.pending,
    snoozed: views?.snoozed,
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <h1 className="-ml-1.5 min-w-0 text-[22px] leading-tight font-semibold tracking-[-0.025em]">
        <PopoverTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            data-view-menu=""
            className="flex max-w-full items-center gap-1 rounded-lg px-1.5 text-left transition-colors focus-ring hover:bg-nav-hover"
          >
            <span className="truncate">{title}</span>
            <ChevronDown className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
          </button>
        </PopoverTrigger>
      </h1>
      <PopoverContent align="start" onCloseAutoFocus={onCloseAutoFocus} className="w-60 p-1.5">
        <nav aria-label={t('inbox.views.label')} className="flex flex-col gap-0.5">
          {viewOrder.map(item => {
            const Icon = viewIcons[item];
            const name = t(`inbox.views.${item}`);
            const count = numbers[item];
            const queued = item === 'sent' && (views?.sent_waiting ?? 0) > 0;
            let accessibleName: string | undefined;
            if (queued) accessibleName = t('inbox.views.sentQueued', { name });
            else if (item === 'all' && count) {
              accessibleName = t('inbox.views.unreadCount', { name, count });
            } else if (count) accessibleName = t('inbox.views.count', { name, count });
            return (
              <button
                key={item}
                type="button"
                aria-label={accessibleName}
                aria-current={item === view ? 'page' : undefined}
                className={pickerRowClass(item === view)}
                onClick={choosing(() => onView(item))}
              >
                <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {queued ? (
                  <Badge variant="outline" className="shrink-0 px-1.5 text-[0.6875rem]">
                    {t('inbox.views.queued')}
                  </Badge>
                ) : null}
                {count ? (
                  <span
                    aria-hidden="true"
                    className="shrink-0 text-xs text-text-muted tabular-nums"
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            );
          })}
          {drafts ? (
            <button
              type="button"
              aria-label={
                drafts.count ? t('drafts.sidebarCount', { count: drafts.count }) : undefined
              }
              className={pickerRowClass(false)}
              onClick={choosing(drafts.onOpen)}
            >
              <FileText className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{t('drafts.sidebar')}</span>
              {drafts.count ? (
                <span aria-hidden="true" className="shrink-0 text-xs text-text-muted tabular-nums">
                  {drafts.count}
                </span>
              ) : null}
            </button>
          ) : null}
        </nav>
        <div className="mt-1.5 flex flex-col gap-0.5 border-t border-divider pt-1.5">
          <button
            type="button"
            data-briefing-trigger=""
            className={pickerRowClass(false)}
            onClick={choosing(onBriefing)}
          >
            <Sparkles className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            {t('briefing.sidebarButton')}
          </button>
          <button type="button" className={pickerRowClass(false)} onClick={choosing(onShortcuts)}>
            <Keyboard className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            {t('inbox.footer.shortcuts')}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
