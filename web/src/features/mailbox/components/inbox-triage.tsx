'use client';

import { Sparkles } from 'lucide-react';

import { INBOX_TRIAGE_TABS, type InboxTriageTab } from '@/features/mailbox/triage-tabs';
import type { InboxTriageCounts } from '@/features/mailbox/types';
import { useT } from '@/i18n';
import { cn } from '@/utils';

/**
 * The hint and the triage tabs over the unified inbox, shown only while the organization's AI
 * triage is on (its counts are not null). Each tab shows the caller's unread mail in it; `null`
 * is every message.
 */
export function InboxTriageTabs({
  counts,
  active,
  onChange,
}: {
  counts: InboxTriageCounts;
  active: InboxTriageTab | null;
  onChange: (tab: InboxTriageTab | null) => void;
}) {
  const t = useT('mailbox');
  const unread: Record<InboxTriageTab, number> = {
    reply: counts.reply + counts.review,
    deadline: counts.deadline,
    fyi: counts.fyi,
  };
  const tab = (value: InboxTriageTab | null, label: string, count?: number) => (
    <button
      key={value ?? 'all'}
      type="button"
      role="tab"
      aria-selected={active === value}
      className={cn(
        'h-9 shrink-0 text-xs focus-ring focus-visible:-outline-offset-2! motion-reduce:transition-none',
        active === value
          ? 'font-medium text-text-main shadow-[inset_0_-1px_var(--text-main)]'
          : 'text-text-muted hover:text-text-main'
      )}
      onClick={() => onChange(value)}
    >
      {label}
      {count ? (
        <>
          {' '}
          <span className="label-mono text-text-muted">{count}</span>
        </>
      ) : null}
    </button>
  );

  return (
    <div
      className="flex shrink-0 items-center gap-3 border-b border-border-main px-4 sm:px-5"
      data-inbox-triage=""
    >
      {/* The mark explains the row on hover; a screen reader hears the same words. */}
      <span title={t('triage.hint')} className="shrink-0 text-text-muted">
        <Sparkles className="size-3.5" aria-hidden="true" />
        <span className="sr-only">{t('triage.hint')}</span>
      </span>
      <div
        role="tablist"
        aria-label={t('triage.tabs.label')}
        className="flex min-w-0 gap-4 overflow-x-auto [scrollbar-width:none]"
      >
        {tab(null, t('triage.tabs.all'))}
        {INBOX_TRIAGE_TABS.map(value => tab(value, t(`triage.tabs.${value}`), unread[value]))}
      </div>
    </div>
  );
}
