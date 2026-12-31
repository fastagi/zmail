'use client';

import { lazy, Suspense, type RefObject } from 'react';

import { ReaderSkeleton } from '@/features/mailbox/components/inbox/inbox-dialogs';
import type {
  InboxPaneActions,
  InboxReaderNavigation,
} from '@/features/mailbox/components/inbox-reading-pane';
import { MailTimeZoneContext } from '@/features/mailbox/components/mail-time';
import type { InboxItem, MailMessage, Mailbox } from '@/features/mailbox/types';
import { useT } from '@/i18n';
import { cn } from '@/utils';

// "Today" shows only while AI triage is on and nothing is open, so it loads on demand.
const InboxTodayBoard = lazy(async () => ({
  default: (await import('@/features/mailbox/components/inbox/inbox-today-board')).InboxTodayBoard,
}));

/** What the empty pane needs to show "Today" instead of the placeholder. */
export interface InboxTodayProps {
  organizationId: number;
  onOpen: (item: InboxItem) => void;
  onAsk: () => void;
}

// The reading pane, with the thread and message readers, loads when a row first opens.
const InboxReadingPane = lazy(async () => ({
  default: (await import('@/features/mailbox/components/inbox-reading-pane')).InboxReadingPane,
}));

export function InboxReadingSection({
  openItem,
  openMailbox,
  timeZone,
  externalProvider,
  roleName,
  navigation,
  onUnavailable,
  actionsRef,
  triageEnabled,
  triageMenuOpen,
  onTriageMenuOpenChange,
  onUseTriageDraft,
  today = null,
}: {
  openItem: InboxItem | null;
  openMailbox: Mailbox | null;
  timeZone: string;
  externalProvider: string | null;
  roleName: string | null;
  navigation: InboxReaderNavigation;
  onUnavailable: () => void;
  actionsRef: RefObject<InboxPaneActions | null>;
  triageEnabled: boolean;
  triageMenuOpen: boolean;
  onTriageMenuOpenChange: (open: boolean) => void;
  onUseTriageDraft: (message: MailMessage, body: string) => void;
  today?: InboxTodayProps | null;
}) {
  const t = useT('mailbox');
  return (
    <section
      aria-label={t('inbox.readingPane')}
      data-reading-pane=""
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-bg-surface',
        !openItem && 'max-lg:hidden'
      )}
    >
      {openItem ? (
        <Suspense fallback={<ReaderSkeleton />}>
          {/* The reader shows times in the list's zone, so a row and its mail agree. */}
          <MailTimeZoneContext value={timeZone}>
            <InboxReadingPane
              key={openItem.id}
              item={openItem}
              access={openMailbox?.access ?? null}
              shared={openMailbox?.type === 'shared'}
              externalProvider={externalProvider}
              roleName={roleName}
              navigation={navigation}
              onUnavailable={onUnavailable}
              actionsRef={actionsRef}
              triage={
                triageEnabled
                  ? {
                      menuOpen: triageMenuOpen,
                      onMenuOpenChange: onTriageMenuOpenChange,
                      onUseDraft: onUseTriageDraft,
                    }
                  : null
              }
            />
          </MailTimeZoneContext>
        </Suspense>
      ) : today ? (
        <Suspense fallback={<ReaderSkeleton />}>
          <InboxTodayBoard
            organizationId={today.organizationId}
            timeZone={timeZone}
            onOpen={today.onOpen}
            onAsk={today.onAsk}
          />
        </Suspense>
      ) : (
        <div className="relative flex h-full min-h-48 items-center justify-center px-6 text-center">
          <div aria-hidden="true" className="dot-grid absolute inset-0 opacity-50" />
          <p className="relative bg-bg-surface px-3 py-1.5 text-sm text-text-muted">
            {t('list.readerEmpty')}
          </p>
        </div>
      )}
    </section>
  );
}
