'use client';

import { useState, type ReactNode } from 'react';
import { Megaphone, Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Progress,
  StatusBadge,
  useWhen,
} from '@/features/mailbox/components/broadcasts/broadcast-shared';
import {
  MailPageHeader,
  OrganizationLostState,
  useMailOrganizationId,
} from '@/features/mailbox/components/mail-organization';
import { PageNote } from '@/components/common/page';
import { EmptyState, ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { useMailBroadcasts } from '@/features/mailbox/hooks/use-mail-broadcasts';
import { useMailContactLists } from '@/features/mailbox/hooks/use-mail-contacts';
import { useMailboxes } from '@/features/mailbox/hooks/use-mailbox';
import { isOrganizationLost, resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

export function BroadcastList({
  enabled,
  notice,
  onCreate,
  onOpen,
}: {
  enabled: boolean;
  /** Shown between the title and the list, such as why nothing can be sent yet. */
  notice?: ReactNode;
  onCreate: () => void;
  onOpen: (broadcastId: number) => void;
}) {
  const t = useT('mailbox');
  const [page, setPage] = useState(1);
  const organizationId = useMailOrganizationId();
  const broadcasts = useMailBroadcasts(organizationId, page);
  const lists = useMailContactLists(organizationId);
  const mailboxes = useMailboxes(organizationId);
  const when = useWhen();
  const create = (
    <Button type="button" icon={<Plus className="size-4" />} disabled={!enabled} onClick={onCreate}>
      {t('broadcasts.new')}
    </Button>
  );

  // The empty state carries the create button itself, so the page never shows it twice.
  const header = (action: ReactNode) => (
    <>
      <MailPageHeader title={t('broadcasts.title')} description={t('broadcasts.description')}>
        {action}
      </MailPageHeader>
      {notice}
    </>
  );

  if (broadcasts.isPending) {
    return (
      <>
        {header(null)}
        <Skeleton className="h-48 w-full" aria-hidden="true" />
      </>
    );
  }
  if (broadcasts.error || !broadcasts.data) {
    if (isOrganizationLost(broadcasts.error)) return <OrganizationLostState />;
    return (
      <>
        {header(null)}
        <ErrorAlert
          message={t(resolveMailboxErrorKey(broadcasts.error))}
          retryLabel={t('actions.retry')}
          onRetry={() => void broadcasts.refetch()}
        />
      </>
    );
  }
  const { items, meta } = broadcasts.data;
  if (items.length === 0) {
    return (
      <>
        {header(null)}
        <EmptyState
          icon={<Megaphone className="size-5" />}
          title={t('broadcasts.emptyTitle')}
          description={t('broadcasts.emptyDescription')}
          action={create}
        />
      </>
    );
  }
  const listNames = new Map((lists.data ?? []).map(list => [list.id, list.name]));
  const senders = new Map((mailboxes.data ?? []).map(mailbox => [mailbox.id, mailbox.address]));

  return (
    <>
      {header(create)}
      <div className="space-y-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('broadcasts.name')}</TableHead>
              <TableHead className="max-sm:hidden">{t('broadcasts.list')}</TableHead>
              <TableHead>{t('broadcasts.status')}</TableHead>
              <TableHead>{t('broadcasts.progress')}</TableHead>
              <TableHead className="text-right max-sm:hidden">{t('broadcasts.when')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(broadcast => (
              <TableRow key={broadcast.id}>
                <TableCell className="max-w-72 truncate py-3 font-medium max-sm:max-w-40">
                  <button
                    type="button"
                    className="max-w-full truncate text-left hover:underline focus-ring"
                    aria-label={t('broadcasts.open', { name: broadcast.name })}
                    onClick={() => onOpen(broadcast.id)}
                  >
                    {broadcast.name}
                  </button>
                  {senders.has(broadcast.mailbox_id) ? (
                    <div className="truncate text-xs font-normal text-text-muted">
                      {t('broadcasts.sentFrom', { address: senders.get(broadcast.mailbox_id)! })}
                    </div>
                  ) : null}
                </TableCell>
                <TableCell className="max-w-48 truncate text-text-subtle max-sm:hidden">
                  {listNames.get(broadcast.list_id) ?? '—'}
                </TableCell>
                <TableCell>
                  <StatusBadge broadcast={broadcast} />
                </TableCell>
                <TableCell>
                  <Progress broadcast={broadcast} />
                </TableCell>
                <TableCell className="text-right text-sm whitespace-nowrap text-text-muted max-sm:hidden">
                  {when(broadcast)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {meta.last_page > 1 ? (
          <div className="flex items-center justify-end gap-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={meta.current_page <= 1}
              onClick={() => setPage(meta.current_page - 1)}
            >
              {t('list.previous')}
            </Button>
            <span className="text-sm text-muted-foreground">
              {t('list.page', { page: meta.current_page, total: meta.last_page })}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={meta.current_page >= meta.last_page}
              onClick={() => setPage(meta.current_page + 1)}
            >
              {t('list.next')}
            </Button>
          </div>
        ) : null}
        <PageNote>{t('broadcasts.safetyHint')}</PageNote>
      </div>
    </>
  );
}
