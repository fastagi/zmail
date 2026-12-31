'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import { toast } from 'sonner';

import { PageNote, PageSection } from '@/components/common/page';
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
import { StatusDot } from '@/features/mailbox/components/admin/parts';
import { ProviderMark } from '@/features/mailbox/components/provider-mark';
import {
  OrganizationLostState,
  useMailOrganizationId,
} from '@/features/mailbox/components/mail-organization';
import {
  EmptyState,
  ErrorAlert,
  useDateTimeFormat,
} from '@/features/mailbox/components/mail-shared';
import type { ExternalMailDirectoryEntry } from '@/features/mailbox/external-mail-schemas';
import { useExternalMailDirectory } from '@/features/mailbox/hooks/use-external-mail';
import { useForceDisconnectExternalMail } from '@/features/mailbox/hooks/use-external-mail-actions';
import { providerName } from '@/features/mailbox/utils/external-mail';
import { isOrganizationLost, resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { useT } from '@/i18n';

/**
 * The part of the team's Mailboxes page about outside accounts (roadmap §5.2): who connected which
 * provider, with the address masked, its status and times, and a forced Disconnect. Message
 * contents and counts never reach this page; the API returns none. Owners and admins only.
 */
export function ExternalConnections() {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  // Cursors of the pages before the current one; the first page has none.
  const [cursors, setCursors] = useState<string[]>([]);
  const [confirming, setConfirming] = useState<number | null>(null);
  const directory = useExternalMailDirectory(organizationId, cursors.at(-1));
  const meta = directory.data?.meta;
  const items = directory.data?.items ?? [];

  if (isOrganizationLost(directory.error)) return <OrganizationLostState />;

  return (
    <PageSection
      title={t('external.directory.title')}
      description={t('external.directory.description')}
    >
      {directory.isPending ? (
        <Skeleton className="h-48 w-full" aria-hidden="true" />
      ) : directory.error || !directory.data ? (
        <ErrorAlert
          message={t(resolveMailboxErrorKey(directory.error))}
          retryLabel={t('actions.retry')}
          onRetry={() => void directory.refetch()}
        />
      ) : items.length === 0 && cursors.length === 0 ? (
        <EmptyState
          icon={<Link2 className="size-5" aria-hidden="true" />}
          title={t('external.directory.emptyTitle')}
          description={t('external.directory.empty')}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('external.directory.columns.account')}</TableHead>
              <TableHead>{t('external.directory.columns.provider')}</TableHead>
              <TableHead>{t('external.directory.columns.owner')}</TableHead>
              <TableHead>{t('external.directory.columns.status')}</TableHead>
              <TableHead>{t('external.directory.columns.lastSynced')}</TableHead>
              <TableHead>{t('external.directory.columns.created')}</TableHead>
              <TableHead className="text-right">
                {t('external.directory.columns.actions')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(entry => (
              <ConnectionRow
                key={entry.id}
                organizationId={organizationId}
                entry={entry}
                confirming={confirming === entry.id}
                onConfirm={() => setConfirming(entry.id)}
                onCancel={() => setConfirming(null)}
              />
            ))}
          </TableBody>
        </Table>
      )}

      {/* One page needs no pager. */}
      {cursors.length > 0 || meta?.has_more ? (
        <nav
          aria-label={t('external.directory.pages')}
          className="flex items-center justify-end gap-2"
        >
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={cursors.length === 0}
            onClick={() => {
              setConfirming(null);
              setCursors(previous => previous.slice(0, -1));
            }}
          >
            {t('admin.previous')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!meta?.has_more || !meta.next_cursor || directory.isFetching}
            onClick={() => {
              const next = meta?.next_cursor;
              if (!next) return;
              setConfirming(null);
              setCursors(previous => [...previous, next]);
            }}
          >
            {t('admin.next')}
          </Button>
        </nav>
      ) : null}
      <PageNote>{t('external.directory.privacy')}</PageNote>
    </PageSection>
  );
}

function ConnectionRow({
  organizationId,
  entry,
  confirming,
  onConfirm,
  onCancel,
}: {
  organizationId: number;
  entry: ExternalMailDirectoryEntry;
  confirming: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useT('mailbox');
  const formatter = useDateTimeFormat();
  const disconnect = useForceDisconnectExternalMail(organizationId);
  const confirmRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const wasConfirming = useRef(false);
  // A shared connection is the organization's team account, so its full address is shown; a
  // member's own account only ever appears masked.
  const shared = entry.shared === true;
  const address = (shared ? entry.account_address : null) ?? entry.masked_account_address;
  const owner = shared
    ? t('external.directory.team')
    : (entry.owner_display_name ??
      (entry.owner_user_id === null
        ? t('external.directory.formerMember')
        : t('external.directory.memberId', { id: entry.owner_user_id })));

  useEffect(() => {
    // The confirmation takes focus when it opens; focus returns to Disconnect when it closes.
    if (confirming) confirmRef.current?.focus();
    else if (wasConfirming.current) triggerRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  const run = () =>
    disconnect.mutate(entry.id, {
      onSuccess: () => {
        toast.success(t('external.directory.disconnected', { address }));
        onCancel();
      },
      onError: failure => {
        if (
          failure instanceof ApiError &&
          failure.errorCode === ApiErrorCode.MAILBOX_EXTERNAL_CONNECTION_NOT_FOUND
        ) {
          toast.error(t('external.directory.gone'));
          onCancel();
        }
      },
    });

  return (
    <Fragment>
      <TableRow data-connection={entry.id}>
        <TableCell className="font-medium">
          <span className="inline-flex items-center gap-2">
            <ProviderMark id={entry.provider} />
            <span className="whitespace-nowrap">{address}</span>
            {shared ? (
              <span className="label-mono shrink-0 text-text-muted">
                {t('external.directory.sharedBadge')}
              </span>
            ) : null}
          </span>
        </TableCell>
        <TableCell className="whitespace-nowrap">{providerName(entry.provider)}</TableCell>
        <TableCell className="whitespace-nowrap">{owner}</TableCell>
        <TableCell>
          <StatusDot
            className="whitespace-nowrap"
            tone={
              entry.status === 'active'
                ? 'good'
                : entry.status === 'needs_reconnect'
                  ? 'waiting'
                  : 'quiet'
            }
          >
            {t(`external.status.${entry.status}`)}
          </StatusDot>
        </TableCell>
        <TableCell className="min-w-28 whitespace-normal text-text-muted">
          {entry.last_synced_at
            ? formatter.format(new Date(entry.last_synced_at))
            : t('external.directory.never')}
        </TableCell>
        <TableCell className="min-w-28 whitespace-normal text-text-muted">
          {formatter.format(new Date(entry.created_at))}
        </TableCell>
        <TableCell className="text-right">
          {entry.status !== 'revoked' && !confirming ? (
            <Button
              ref={triggerRef}
              type="button"
              size="sm"
              variant="ghost"
              aria-label={t('external.directory.disconnectLabel', { address })}
              onClick={() => {
                disconnect.reset();
                onConfirm();
              }}
            >
              {t('external.directory.disconnect')}
            </Button>
          ) : null}
        </TableCell>
      </TableRow>
      {confirming ? (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={7} className="whitespace-normal">
            <div
              ref={confirmRef}
              tabIndex={-1}
              role="group"
              aria-labelledby={`force-disconnect-${entry.id}`}
              aria-describedby={`force-disconnect-${entry.id}-detail`}
              className="space-y-3 border-l-2 border-error py-1 pl-4 outline-none"
            >
              <p id={`force-disconnect-${entry.id}`} className="text-sm font-medium text-text-main">
                {t('external.directory.confirmTitle', { address, owner })}
              </p>
              <p id={`force-disconnect-${entry.id}-detail`} className="text-xs text-text-muted">
                {t(shared ? 'external.directory.confirmShared' : 'external.directory.confirm')}
              </p>
              {disconnect.error ? (
                <p role="alert" className="text-xs text-error">
                  {t('external.directory.disconnectFailed')}
                </p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={disconnect.isPending}
                  onClick={onCancel}
                >
                  {t('external.manage.cancel')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  loading={disconnect.isPending}
                  onClick={run}
                >
                  {t('external.directory.confirmAction')}
                </Button>
              </div>
            </div>
          </TableCell>
        </TableRow>
      ) : null}
    </Fragment>
  );
}
