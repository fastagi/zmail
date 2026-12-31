'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Archive, Clock, FileText, Inbox, PenLine, Send, Settings, Star } from 'lucide-react';

import { NavGroup, NavRow } from '@/components/common/nav-row';
import { ROUTES } from '@/constants/routes';
import {
  COMPOSE_DRAFTS,
  COMPOSE_PARAM,
  COMPOSE_RESUME,
} from '@/features/mailbox/components/mailbox-params';
import { useInboxCounts, useInboxTimezone } from '@/features/mailbox/hooks/use-inbox';
import { useMailDrafts } from '@/features/mailbox/hooks/use-mail-drafts';
import { useMailboxes } from '@/features/mailbox/hooks/use-mailbox';
import type { InboxView } from '@/features/mailbox/types';
import { accountColor } from '@/features/mailbox/utils/account-color';
import { canComposeFrom } from '@/features/mailbox/utils/connected-mailbox';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const views = [
  ['all', 'inbox', Inbox],
  ['pending', 'starred', Star],
  ['snoozed', 'snoozed', Clock],
  ['sent', 'sent', Send],
] as const satisfies readonly (readonly [InboxView, string, unknown])[];

/**
 * The personal space's menu: Compose, the caller's mail by view across every account, then each
 * account. Every entry is an address of the one personal inbox, so a reload keeps the place.
 */
export default function PersonalNav({
  organizationId,
  onNavigate,
}: {
  organizationId: number;
  onNavigate?: () => void;
}) {
  const t = useT('nav');
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { zone, ready } = useInboxTimezone();
  const mailboxes = useMailboxes(organizationId);
  const counts = useInboxCounts(organizationId, zone, { enabled: ready });
  const list = (mailboxes.data ?? []).filter(mailbox => mailbox.access.view);
  const sendable = list.some(canComposeFrom);
  const drafts = useMailDrafts(organizationId, sendable);
  const unreadByMailbox = new Map(
    counts.data?.mailboxes.map(item => [item.mailbox_id, item.unread])
  );

  const onInbox = pathname === ROUTES.CONSOLE.MAILBOXES;
  const box = searchParams.get('box');
  const view = searchParams.get('view') ?? 'all';
  const inboxHref = (params: Record<string, string> = {}) =>
    `${ROUTES.CONSOLE.MAILBOXES}?${new URLSearchParams({ org: String(organizationId), ...params })}`;
  const numbers: Partial<Record<InboxView, number>> = {
    all: counts.data?.views.all_unread,
    pending: counts.data?.views.pending,
    snoozed: counts.data?.views.snoozed,
  };
  const viewRow = (item: InboxView, key: 'inbox' | 'starred' | 'snoozed' | 'sent' | 'archive', Icon: typeof Inbox) => (
    <NavRow
      key={item}
      href={inboxHref(item === 'all' ? {} : { view: item })}
      active={onInbox && box === null && view === item}
      icon={<Icon className="size-4" strokeWidth={1.75} />}
      count={numbers[item]}
      aria-label={
        item === 'all' && numbers.all
          ? t('unread', { name: t(key), count: numbers.all })
          : undefined
      }
      onClick={onNavigate}
    >
      {t(key)}
    </NavRow>
  );

  return (
    <>
      <Link
        href={inboxHref({ [COMPOSE_PARAM]: COMPOSE_RESUME })}
        data-compose-trigger=""
        onClick={onNavigate}
        className="flex h-9 items-center justify-center gap-2 rounded-sm border border-text-main bg-bg-surface text-[13.5px] font-medium tracking-[-0.01em] text-text-main transition-colors duration-150 focus-ring focus-inset hover:bg-block hover:text-block-ink motion-reduce:transition-none"
      >
        <PenLine className="size-[15px]" aria-hidden="true" />
        {t('compose')}
      </Link>
      <NavGroup>
        {views.map(([item, key, Icon]) => viewRow(item, key, Icon))}
        <NavRow
          href={inboxHref({ [COMPOSE_PARAM]: COMPOSE_DRAFTS })}
          active={false}
          icon={<FileText className="size-4" strokeWidth={1.75} />}
          count={drafts.data?.length}
          onClick={onNavigate}
        >
          {t('drafts')}
        </NavRow>
        {viewRow('archive', 'archive', Archive)}
      </NavGroup>
      <NavGroup title={t('accountsHeading')}>
        {list.map(mailbox => {
          const unread = unreadByMailbox.get(mailbox.id);
          return (
            <NavRow
              key={mailbox.id}
              href={inboxHref({ box: String(mailbox.id) })}
              active={onInbox && box === String(mailbox.id)}
              icon={
                <span className={cn('size-2 rounded-full', accountColor(mailbox.id))} />
              }
              count={unread}
              aria-label={
                unread ? t('unread', { name: mailbox.address, count: unread }) : undefined
              }
              title={mailbox.address}
              className="text-[13px]"
              onClick={onNavigate}
            >
              {mailbox.address}
            </NavRow>
          );
        })}
        {mailboxes.data && list.length === 0 ? (
          <p className="px-2.5 py-1 text-[12.5px] text-text-muted">{t('accountsEmpty')}</p>
        ) : null}
        <NavRow
          href={`${ROUTES.CONSOLE.ACCOUNTS}?org=${organizationId}`}
          active={pathname.startsWith(ROUTES.CONSOLE.ACCOUNTS)}
          icon={<Settings className="size-4" strokeWidth={1.75} />}
          onClick={onNavigate}
        >
          {t('accounts')}
        </NavRow>
      </NavGroup>
    </>
  );
}
