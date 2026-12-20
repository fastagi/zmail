'use client';

import { lazy, Suspense, useState } from 'react';
import { ArrowDownWideNarrow, Check, ChevronsUpDown, Settings2, Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  LockedMailboxRow,
  MailboxRow,
  sidebarGroups,
  ungroupedKey,
  type GroupKey,
  type SidebarGroup,
} from '@/features/mailbox/components/inbox-picker-groups';
import { LabelDot } from '@/features/mailbox/components/mailbox-sidebar';
import { SendQuotaCard } from '@/features/mailbox/components/send-quota-card';
import type { ExternalMailConnection } from '@/features/mailbox/external-mail-schemas';
import type { InboxCounts, MailRole, Mailbox } from '@/features/mailbox/types';
import { useChoicePopover } from '@/features/mailbox/hooks/use-choice-popover';
import { isOwnConnectedMailbox } from '@/features/mailbox/utils/connected-mailbox';
import { useT } from '@/i18n';
import { cn } from '@/utils';

// The connected accounts load only when the viewer has one or may add one.
const ConnectedMailboxes = lazy(() => import('./inbox-picker-connected'));

/** A role narrowing of the list: a role id, or `none` for the mailboxes without one. */
export type InboxRoleFilter = number | 'none';

/**
 * The external mailboxes section: the viewer's own connections when known (they decorate the
 * connected mailboxes with their provider and status), the "Add external mailbox" entry (null when
 * the instance offers no connector), and their management.
 */
export interface InboxPickerExternal {
  connections: readonly ExternalMailConnection[] | undefined;
  onAdd: (() => void) | null;
  onManage: () => void;
}

export interface InboxPickerPublicMailbox {
  domain: string;
  onClaim: () => void;
}

export interface InboxMailboxPickerProps {
  /** What the list is narrowed to, as the button says it; null while it lists every mailbox. */
  narrowedLabel: string | null;
  /** The personal space has accounts, no roles, and nobody else's mailboxes. */
  personal: boolean;
  sort: string;
  onSort: (value: string) => void;
  counts: InboxCounts | undefined;
  /** Every mailbox the caller has any access to. */
  mailboxes: readonly Mailbox[];
  roles: readonly MailRole[] | undefined;
  canManage: boolean;
  box: number | null;
  role: InboxRoleFilter | null;
  /** Lists every mailbox again. */
  onAll: () => void;
  onBox: (mailboxId: number) => void;
  onRole: (role: InboxRoleFilter) => void;
  onManageRoles: () => void;
  external: InboxPickerExternal;
  /** The personal space may still claim a free address on the instance's own domain. */
  publicMailbox: InboxPickerPublicMailbox | null;
}

/**
 * Which mailboxes the inbox lists. Every one by default; a team's are grouped by mail role, in
 * the API's order with Ungrouped last, and a role narrows the list as a mailbox does. One the
 * caller administers but cannot read is locked, without a number, and cannot be chosen. Members
 * see only roles holding a mailbox they can see. Owners and admins get "Manage roles" beside the
 * heading. At the foot, what the caller sent today.
 */
export function InboxMailboxPicker(props: InboxMailboxPickerProps) {
  const t = useT('mailbox');
  const { open, onOpenChange, triggerRef, choose, onCloseAutoFocus } = useChoicePopover();
  const all = t(props.personal ? 'inbox.picker.allAccounts' : 'inbox.picker.allMailboxes');
  const current = props.narrowedLabel ?? all;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          data-mailbox-picker=""
          aria-label={t('inbox.picker.label', { current })}
          className="affect-field flex h-8 max-w-52 min-w-0 items-center gap-1.5 rounded-[10px] bg-bg-surface px-2.5 text-[13px] text-text-subtle focus-ring"
        >
          <span className="min-w-0 flex-1 truncate">{current}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-text-muted" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[min(560px,var(--radix-popover-content-available-height))] w-[300px] overflow-y-auto p-1.5"
      >
        <PickerContent {...props} all={all} close={choose} />
      </PopoverContent>
    </Popover>
  );
}

function PickerContent({
  all,
  close,
  personal,
  sort,
  onSort,
  counts,
  mailboxes,
  roles,
  canManage,
  box,
  role,
  onAll,
  onBox,
  onRole,
  onManageRoles,
  external,
  publicMailbox,
}: InboxMailboxPickerProps & { all: string; close: () => void }) {
  const t = useT('mailbox');
  const unreadByMailbox = new Map(counts?.mailboxes.map(item => [item.mailbox_id, item.unread]));
  const unreadByRole = new Map(counts?.roles.map(item => [item.role_id, item.unread]));
  const choosing =
    <Args extends unknown[]>(choose: (...args: Args) => void) =>
    (...args: Args) => {
      close();
      choose(...args);
    };
  const chooseBox = choosing(onBox);

  // A member's connected accounts are private copies: their owner finds them under "Connected by
  // me", and nobody else lists them among the team's. A connected shared mailbox is the team's.
  const listed = mailboxes.filter(mailbox => !isOwnConnectedMailbox(mailbox));
  const mine = mailboxes.filter(isOwnConnectedMailbox);
  const showConnected = mine.length > 0 || external.onAdd !== null;
  const ordered =
    sort === 'default'
      ? listed
      : [...listed].sort((a, b) => {
          if (sort === 'unread') {
            const difference = (unreadByMailbox.get(b.id) ?? 0) - (unreadByMailbox.get(a.id) ?? 0);
            if (difference) return difference;
          }
          return a.address.localeCompare(b.address);
        });
  const groups = sidebarGroups(ordered, roles ?? [], canManage, {
    ungroupedName: t('inbox.groups.ungrouped'),
    unreadByRole,
    ungroupedUnread: counts?.ungrouped_unread ?? 0,
  });
  // Without roles there is nothing to group: the mailboxes are listed themselves instead of
  // behind a lone Ungrouped folder.
  const flat = personal || groups.length === 1;
  const activeKey =
    role !== null
      ? String(role)
      : box !== null
        ? (groups.find(group => group.mailboxes.some(mailbox => mailbox.id === box))?.key ?? null)
        : null;
  const [folded, setFolded] = useState<Record<GroupKey, boolean>>({});
  const isOpen = (group: SidebarGroup) =>
    folded[group.key] === undefined
      ? group.key === activeKey || (group.key === ungroupedKey && groups.length === 1)
      : !folded[group.key];
  // A role opens on its mailboxes and stays up, since one of them may be what was meant.
  const chooseGroup = (group: SidebarGroup) => {
    if (role !== null && String(role) === group.key) {
      setFolded(current => ({ ...current, [group.key]: isOpen(group) }));
      return;
    }
    setFolded(current => ({ ...current, [group.key]: false }));
    onRole(group.filter);
  };

  const row = (mailbox: Mailbox, atTop: boolean) =>
    mailbox.access.view ? (
      <MailboxRow
        key={mailbox.id}
        mailbox={mailbox}
        unread={unreadByMailbox.get(mailbox.id) ?? 0}
        selected={mailbox.id === box}
        flat={atTop}
        onSelect={() => chooseBox(mailbox.id)}
      />
    ) : (
      <LockedMailboxRow key={mailbox.id} mailbox={mailbox} flat={atTop} />
    );

  const everything = box === null && role === null;
  return (
    <>
      <button
        type="button"
        aria-current={everything ? 'page' : undefined}
        className={pickerRowClass(everything)}
        onClick={choosing(onAll)}
      >
        <span className="min-w-0 flex-1 truncate">{all}</span>
        {everything ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}
      </button>
      {!personal || ordered.length > 0 ? (
        <nav
          aria-label={personal ? t('inbox.publicMailbox.myZmailGroup') : t('inbox.groups.label')}
          className="flex flex-col gap-0.5"
        >
          <div className="flex min-h-9 items-center gap-1 pt-2 pl-3">
            <p className="min-w-0 flex-1 truncate text-xs font-medium text-text-muted">
              {personal
                ? t('inbox.publicMailbox.myZmailGroup')
                : showConnected
                  ? t('external.sidebar.team')
                  : flat
                    ? t('inbox.groups.mailboxes')
                    : t('inbox.groups.label')}
            </p>
            {ordered.length > 1 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    isIcon
                    size="xs"
                    variant="ghost"
                    aria-label={t('inbox.sort.label')}
                    title={t('inbox.sort.label')}
                    className="text-text-muted hover:text-text-main"
                  >
                    <ArrowDownWideNarrow className="size-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuRadioGroup value={sort} onValueChange={onSort}>
                    {(['default', 'address', 'unread'] as const).map(value => (
                      <DropdownMenuRadioItem key={value} value={value}>
                        {t(`inbox.sort.${value}`)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            {canManage && !personal ? (
              <Button
                type="button"
                isIcon
                size="xs"
                variant="ghost"
                aria-label={t('inbox.groups.manage')}
                title={t('inbox.groups.manage')}
                className="text-text-muted hover:text-text-main"
                onClick={choosing(onManageRoles)}
              >
                <Settings2 className="size-3.5" />
              </Button>
            ) : null}
          </div>
          {flat
            ? ordered.map(mailbox => row(mailbox, true))
            : groups.map(group => {
                const unfolded = isOpen(group);
                const selected = role !== null && String(role) === group.key;
                return (
                  <div key={group.key} className="flex flex-col gap-0.5">
                    <button
                      type="button"
                      aria-expanded={unfolded}
                      aria-current={selected ? 'page' : undefined}
                      aria-label={
                        group.unread > 0
                          ? t('inbox.groups.unread', { name: group.name, count: group.unread })
                          : undefined
                      }
                      className={pickerRowClass(selected)}
                      onClick={() => chooseGroup(group)}
                    >
                      {group.role ? (
                        <LabelDot color={group.role.color} className="size-[7px] rounded-[2px]" />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="size-[7px] shrink-0 rounded-[2px] border border-text-faint"
                        />
                      )}
                      <span className="min-w-0 flex-1 truncate">{group.name}</span>
                      {group.unread > 0 ? (
                        <span
                          aria-hidden="true"
                          className="shrink-0 text-xs text-text-muted tabular-nums"
                        >
                          {group.unread}
                        </span>
                      ) : null}
                    </button>
                    {unfolded ? group.mailboxes.map(mailbox => row(mailbox, false)) : null}
                  </div>
                );
              })}
        </nav>
      ) : null}
      {showConnected ? (
        <Suspense fallback={null}>
          <ConnectedMailboxes
            external={{
              connections: external.connections,
              onAdd: external.onAdd ? choosing(external.onAdd) : null,
              onManage: choosing(external.onManage),
            }}
            mailboxes={mine}
            unreadByMailbox={unreadByMailbox}
            box={box}
            onBox={chooseBox}
          />
        </Suspense>
      ) : null}
      {publicMailbox ? (
        <button
          type="button"
          data-slot="public-mailbox-cta"
          className="mt-1 flex w-full items-start gap-2.5 rounded-[10px] px-3 py-2 text-left transition-colors focus-ring hover:bg-nav-hover"
          onClick={choosing(publicMailbox.onClaim)}
        >
          <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            <span className="block text-[13px] font-medium">
              {t('inbox.publicMailbox.sidebarAction', { domain: publicMailbox.domain })}
            </span>
            <span className="mt-0.5 block text-xs leading-[17px] text-text-muted">
              {t('inbox.publicMailbox.sidebarDescription')}
            </span>
          </span>
        </button>
      ) : null}
      <div className="mt-1.5">
        <SendQuotaCard
          canManage={canManage && !personal}
          sentWaiting={counts?.views.sent_waiting ?? 0}
        />
      </div>
    </>
  );
}

/** A row of the picker: 32px, a grey fill when chosen. */
export function pickerRowClass(selected: boolean): string {
  return cn(
    'flex h-8 w-full min-w-0 shrink-0 items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px] transition-colors duration-150 focus-ring motion-reduce:transition-none',
    selected
      ? 'bg-tray font-medium text-text-main'
      : 'text-text-subtle hover:bg-nav-hover hover:text-text-main'
  );
}
