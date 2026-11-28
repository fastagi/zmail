'use client';

import { Lock } from 'lucide-react';

import type { InboxRoleFilter } from '@/features/mailbox/components/inbox-sidebar';
import type { MailRole, Mailbox } from '@/features/mailbox/types';
import { useT } from '@/i18n';
import { cn } from '@/utils';

/** The key of a sidebar group: a role id, or `none` for Ungrouped. */
export type GroupKey = string;
export const ungroupedKey: GroupKey = 'none';

export interface SidebarGroup {
  key: GroupKey;
  filter: InboxRoleFilter;
  name: string;
  role: MailRole | null;
  mailboxes: Mailbox[];
  unread: number;
}

/**
 * A mailbox of the sidebar: under its role, or, `flat`, at the top level when there are no roles.
 * In the rail a flat mailbox is the first letter of its address, its address on hover.
 */
export function MailboxRow({
  mailbox,
  unread,
  selected,
  flat = false,
  rail = false,
  className,
  onSelect,
}: {
  mailbox: Mailbox;
  unread: number;
  selected: boolean;
  flat?: boolean;
  rail?: boolean;
  className?: string;
  onSelect: () => void;
}) {
  const t = useT('mailbox');
  return (
    <button
      type="button"
      aria-label={
        unread > 0 ? t('views.unread', { name: mailbox.address, count: unread }) : undefined
      }
      aria-current={selected ? 'page' : undefined}
      title={rail ? mailbox.address : undefined}
      className={cn(
        'flex h-[30px] w-full min-w-0 shrink-0 items-center gap-2.5 rounded-[8px] pr-3 text-left text-[12.5px] transition-colors focus-ring motion-reduce:transition-none',
        flat ? 'pl-3' : 'pl-[29px]',
        rail && 'justify-center px-0 lg:justify-start lg:px-3',
        selected
          ? 'bg-blue-50 font-semibold text-blue-800 dark:bg-blue-950/65 dark:text-blue-200'
          : 'text-text-subtle hover:bg-nav-hover',
        className
      )}
      onClick={onSelect}
    >
      {rail ? (
        <span
          aria-hidden="true"
          className="flex size-5 shrink-0 items-center justify-center rounded-full bg-row-selected text-[11px] font-semibold text-text-muted uppercase lg:hidden"
        >
          {mailbox.address.charAt(0)}
        </span>
      ) : null}
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          rail && 'sr-only lg:not-sr-only lg:min-w-0 lg:flex-1 lg:truncate'
        )}
      >
        {mailbox.address}
      </span>
      <span data-slot="mailbox-source" className="empty:hidden" />
      {unread > 0 ? (
        <span
          aria-hidden="true"
          className={cn(
            'shrink-0 text-xs text-text-faint tabular-nums',
            rail && 'hidden lg:inline'
          )}
        >
          {unread}
        </span>
      ) : null}
    </button>
  );
}

/** A mailbox the caller administers but cannot read: its address and a lock, never chosen. */
export function LockedMailboxRow({
  mailbox,
  flat = false,
  className,
}: {
  mailbox: Mailbox;
  flat?: boolean;
  className?: string;
}) {
  const t = useT('mailbox');
  return (
    <div
      className={cn(
        'h-[30px] min-w-0 items-center gap-2.5 rounded-[8px] pr-3 text-[12.5px] text-text-faint',
        flat ? 'pl-3' : 'pl-[29px]',
        className
      )}
    >
      <span className="min-w-0 flex-1 truncate">{mailbox.address}</span>
      <Lock className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">{t('inbox.groups.locked')}</span>
    </div>
  );
}

/**
 * The roles in the API's order, then Ungrouped. A mailbox belongs to the group of its `role_id`;
 * one whose role is not listed is ungrouped, so no mailbox is hidden. Members see only roles with
 * a mailbox in their list, as the API answers them.
 */
export function sidebarGroups(
  mailboxes: readonly Mailbox[],
  roles: readonly MailRole[],
  canManage: boolean,
  {
    ungroupedName,
    unreadByRole,
    ungroupedUnread,
  }: { ungroupedName: string; unreadByRole: Map<number, number>; ungroupedUnread: number }
): SidebarGroup[] {
  const shown = visibleRoles(mailboxes, roles, canManage);
  const shownIds = new Set(shown.map(role => role.id));
  return [
    ...shown.map(role => ({
      key: String(role.id),
      filter: role.id,
      name: role.name,
      role,
      mailboxes: mailboxes.filter(mailbox => mailbox.role_id === role.id),
      unread: unreadByRole.get(role.id) ?? 0,
    })),
    {
      key: ungroupedKey,
      filter: 'none' as const,
      name: ungroupedName,
      role: null,
      mailboxes: mailboxes.filter(
        mailbox =>
          mailbox.role_id === undefined ||
          mailbox.role_id === null ||
          !shownIds.has(mailbox.role_id)
      ),
      unread: ungroupedUnread,
    },
  ];
}

/** The roles the sidebar lists: all for owners and admins, else those holding a listed mailbox. */
export function visibleRoles(
  mailboxes: readonly Mailbox[],
  roles: readonly MailRole[],
  canManage: boolean
): MailRole[] {
  return roles.filter(role => canManage || mailboxes.some(mailbox => mailbox.role_id === role.id));
}
