'use client';

import { Mail, Plus, Settings2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import type { InboxPickerExternal } from '@/features/mailbox/components/inbox-mailbox-picker';
import type { Mailbox } from '@/features/mailbox/types';
import { providerName, statusDotClassName } from '@/features/mailbox/utils/external-mail';
import { useT } from '@/i18n';
import { cn } from '@/utils';

/**
 * "Connected by me": the viewer's connected mailboxes from the mailbox list, so they stay listed
 * whatever the connector list or the connections say. While the connections are known, each row
 * carries its provider and a status dot (green syncing, amber needs reconnecting, grey
 * disconnected). "Add external mailbox" follows while the instance offers a connector.
 */
export default function ConnectedMailboxes({
  external,
  mailboxes,
  unreadByMailbox,
  box,
  onBox,
}: {
  external: InboxPickerExternal;
  /** The viewer's connected mailboxes, in the list's order. */
  mailboxes: readonly Mailbox[];
  unreadByMailbox: Map<number, number>;
  box: number | null;
  onBox: (mailboxId: number) => void;
}) {
  const t = useT('mailbox');
  const byMailbox = new Map(
    (external.connections ?? []).map(connection => [connection.mailbox_id, connection])
  );
  const label = t('external.sidebar.mine');
  return (
    <nav aria-label={label} className="flex flex-col gap-0.5" data-sidebar-section="connected">
      <div className="flex min-h-9 items-center gap-1 pt-2 pl-3">
        <p className="min-w-0 flex-1 truncate text-xs font-medium text-text-muted">
          {label}
        </p>
        {external.connections && external.connections.length > 0 ? (
          <Button
            type="button"
            isIcon
            size="xs"
            variant="ghost"
            aria-label={t('external.sidebar.manage')}
            title={t('external.sidebar.manage')}
            className="text-text-faint hover:text-text-main"
            onClick={external.onManage}
          >
            <Settings2 className="size-3.5" />
          </Button>
        ) : null}
      </div>
      {mailboxes.map(mailbox => {
        const connection = byMailbox.get(mailbox.id);
        const unread = unreadByMailbox.get(mailbox.id) ?? 0;
        const selected = mailbox.id === box;
        let name: string | undefined;
        if (connection) {
          const provider = providerName(connection.provider);
          const status = t(`external.status.${connection.status}`);
          name =
            unread > 0
              ? t('external.sidebar.rowUnread', {
                  address: mailbox.address,
                  provider,
                  status,
                  count: unread,
                })
              : t('external.sidebar.row', { address: mailbox.address, provider, status });
        } else if (unread > 0) {
          name = t('views.unread', { name: mailbox.address, count: unread });
        }
        return (
          <button
            key={mailbox.id}
            type="button"
            aria-label={name}
            aria-current={selected ? 'page' : undefined}
            title={mailbox.address}
            data-connected-mailbox={mailbox.id}
            data-connection-status={connection?.status}
            className={cn(
              'flex h-[30px] w-full min-w-0 shrink-0 items-center gap-2 rounded-[8px] pr-3 pl-3 text-left text-[12.5px] transition-colors focus-ring motion-reduce:transition-none',
              selected
                ? 'bg-tray font-medium text-text-main'
                : 'text-text-subtle hover:bg-nav-hover'
            )}
            onClick={() => onBox(mailbox.id)}
          >
            <span
              aria-hidden="true"
              className="relative flex size-5 shrink-0 items-center justify-center"
            >
              <span className="grid size-5 place-items-center rounded-md bg-row-selected text-[10px] font-semibold text-text-muted">
                {connection ? (
                  providerName(connection.provider).charAt(0)
                ) : (
                  <Mail className="size-3" />
                )}
              </span>
              {connection ? (
                <span
                  data-status-dot={connection.status}
                  className={cn(
                    'absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-popover',
                    statusDotClassName(connection.status)
                  )}
                />
              ) : null}
            </span>
            <span
              aria-hidden={name ? 'true' : undefined}
              className="min-w-0 flex-1 truncate"
            >
              {mailbox.address}
            </span>
            {unread > 0 ? (
              <span
                aria-hidden="true"
                className="shrink-0 text-xs text-text-muted tabular-nums"
              >
                {unread}
              </span>
            ) : null}
          </button>
        );
      })}
      {external.onAdd ? (
        <button
          type="button"
          className={cn(
            'flex h-[30px] w-full min-w-0 shrink-0 items-center gap-2 rounded-[8px] px-3 text-left text-[12.5px] text-text-muted transition-colors focus-ring hover:bg-nav-hover hover:text-text-main motion-reduce:transition-none'
          )}
          onClick={external.onAdd}
        >
          <Plus className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">
            {t('external.sidebar.add')}
          </span>
        </button>
      ) : null}
    </nav>
  );
}
