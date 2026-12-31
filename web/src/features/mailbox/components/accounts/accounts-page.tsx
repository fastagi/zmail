'use client';

import { lazy, Suspense, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { AtSign, Plus } from 'lucide-react';

import { PageHeader, PageNote, PageSection, SettingRow } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ROUTES } from '@/constants/routes';
import { StatusDot, type StatusTone } from '@/features/mailbox/components/admin/parts';
import { ConnectedAccountDialog } from '@/features/mailbox/components/accounts/connected-account-dialog';
import { PersonalSpaceBoundary } from '@/features/mailbox/components/accounts/personal-space-boundary';
import { reconnectHref } from '@/features/mailbox/components/accounts/reconnect-href';
import { ClaimPublicMailboxCard } from '@/features/mailbox/components/claim-public-mailbox-card';
import {
  EmptyState,
  ErrorAlert,
  relativeTime,
  useDateTimeFormat,
  useRelativeTimeFormat,
} from '@/features/mailbox/components/mail-shared';
import { ProviderMark } from '@/features/mailbox/components/provider-mark';
import type {
  ExternalMailConnection,
  ExternalMailConnectionStatus,
  ExternalMailConnector,
} from '@/features/mailbox/external-mail-schemas';
import {
  useExternalMailConnections,
  useExternalMailConnectors,
} from '@/features/mailbox/hooks/use-external-mail';
import { useBeginExternalAuthorization } from '@/features/mailbox/hooks/use-external-mail-actions';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import { useMailboxes } from '@/features/mailbox/hooks/use-mailbox';
import { usePublicMailboxOptions } from '@/features/mailbox/hooks/use-public-mailbox';
import type { Mailbox } from '@/features/mailbox/types';
import { canComposeFrom, isConnectedMailbox } from '@/features/mailbox/utils/connected-mailbox';
import {
  displayExternalProviderLabel,
  providerName,
  reconnectKind,
} from '@/features/mailbox/utils/external-mail';
import { useT } from '@/i18n';

// A mailbox's own settings (signature, triage, agents) load when first opened.
const MailboxAccessPanel = lazy(async () => ({
  default: (await import('@/features/mailbox/components/mailbox-access-panel')).MailboxAccessPanel,
}));

const STATUS_TONE: Record<ExternalMailConnectionStatus, StatusTone> = {
  active: 'good',
  needs_reconnect: 'waiting',
  revoked: 'quiet',
};

/** The caller's own mail accounts: the outside ones they connected and their Zmail addresses. */
export function AccountsPage() {
  const t = useT('mailbox');
  return (
    <PersonalSpaceBoundary
      header={<PageHeader title={t('accounts.title')} description={t('accounts.description')} />}
    >
      {organizationId => <Accounts organizationId={organizationId} />}
    </PersonalSpaceBoundary>
  );
}

function Accounts({ organizationId }: { organizationId: number }) {
  const t = useT('mailbox');
  const mailboxes = useMailboxes(organizationId, { live: true });
  const connectors = useExternalMailConnectors(organizationId);
  const canConnect = (connectors.data ?? []).some(connector => connector.capabilities.read);
  const readConnections = canConnect || (mailboxes.data ?? []).some(isConnectedMailbox);
  const connections = useExternalMailConnections(organizationId, { enabled: readConnections });
  const [managedId, setManagedId] = useState<number | null>(null);
  const [settingsId, setSettingsId] = useState<number | null>(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const openSettings = (mailboxId: number) => {
    setManagedId(null);
    setSettingsLoaded(true);
    setSettingsId(mailboxId);
  };

  const list = mailboxes.data ?? [];
  const bound = connections.data ?? [];
  const zmail = list.filter(mailbox => !isConnectedMailbox(mailbox) && mailbox.access.view);
  const sendable = list.filter(canComposeFrom);
  const loading =
    mailboxes.isPending || connectors.isPending || (readConnections && connections.isPending);
  const failed = mailboxes.isError && !mailboxes.data;
  const connectionsFailed = readConnections && connections.isError && !connections.data;
  const managed = bound.find(connection => connection.id === managedId) ?? null;

  const connectLink = canConnect ? (
    <Button asChild>
      <Link href={mailOrganizationHref(ROUTES.CONSOLE.ACCOUNT_CONNECT, organizationId)}>
        <Plus className="size-4" aria-hidden="true" />
        {t('accounts.add')}
      </Link>
    </Button>
  ) : null;

  let content: ReactNode = null;
  if (loading) {
    content = <Skeleton className="h-48 w-full" aria-hidden="true" />;
  } else if (failed) {
    content = (
      <ErrorAlert
        message={t('accounts.loadFailed')}
        retryLabel={t('actions.retry')}
        onRetry={() => void mailboxes.refetch()}
      />
    );
  } else if (bound.length + zmail.length > 0) {
    content = (
      <AccountsTable>
        {bound.map(connection => (
          <ConnectionRow
            key={`connection-${connection.id}`}
            organizationId={organizationId}
            connection={connection}
            mailbox={list.find(mailbox => mailbox.id === connection.mailbox_id)}
            connectors={connectors.data}
            now={connections.dataUpdatedAt}
            onManage={() => setManagedId(connection.id)}
          />
        ))}
        {zmail.map(mailbox => (
          <ZmailRow key={mailbox.id} mailbox={mailbox} onManage={() => openSettings(mailbox.id)} />
        ))}
      </AccountsTable>
    );
  } else if (!connectionsFailed) {
    content = (
      <EmptyState
        icon={<AtSign className="size-5" aria-hidden="true" />}
        title={t('accounts.emptyTitle')}
        description={t(canConnect ? 'accounts.empty' : 'accounts.emptyNoProviders')}
      />
    );
  }

  return (
    <>
      <PageHeader title={t('accounts.title')} description={t('accounts.description')}>
        {connectLink}
      </PageHeader>
      {connectionsFailed ? (
        <ErrorAlert
          message={t('accounts.connectionsFailed')}
          retryLabel={t('actions.retry')}
          onRetry={() => void connections.refetch()}
        />
      ) : null}
      {content}
      <FreeAddress organizationId={organizationId} />
      {!loading && sendable.length > 0 ? (
        <SettingRow
          title={t('accounts.signature.title')}
          description={t('accounts.signature.description')}
        >
          <SignatureAction mailboxes={sendable} onEdit={openSettings} />
        </SettingRow>
      ) : null}

      <ConnectedAccountDialog
        organizationId={organizationId}
        connection={managed}
        hasMailbox={list.some(mailbox => mailbox.id === managed?.mailbox_id)}
        connectors={connectors.data}
        onClose={() => setManagedId(null)}
        onSettings={openSettings}
      />
      {settingsLoaded ? (
        <Suspense fallback={null}>
          <MailboxAccessPanel
            mailbox={list.find(mailbox => mailbox.id === settingsId) ?? null}
            onClose={() => setSettingsId(null)}
            onRefresh={() => void mailboxes.refetch()}
          />
        </Suspense>
      ) : null}
    </>
  );
}

function AccountsTable({ children }: { children: ReactNode }) {
  const t = useT('mailbox');
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="pl-0">{t('accounts.columns.account')}</TableHead>
          <TableHead className="max-md:hidden">{t('accounts.columns.access')}</TableHead>
          <TableHead className="max-md:hidden">{t('accounts.columns.lastSynced')}</TableHead>
          <TableHead className="max-sm:hidden">{t('accounts.columns.status')}</TableHead>
          <TableHead className="pr-0">
            <span className="sr-only">{t('accounts.columns.actions')}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>{children}</TableBody>
    </Table>
  );
}

/** One account. On a phone its status sits under the address, and the other columns drop out. */
function AccountRow({
  mark,
  address,
  kind,
  access,
  synced,
  status,
  actions,
}: {
  mark: string;
  address: string;
  kind: string;
  access: ReactNode;
  synced: ReactNode;
  status: ReactNode;
  actions: ReactNode;
}) {
  return (
    <TableRow>
      <TableCell className="py-3 pl-0 whitespace-normal">
        <div className="flex items-center gap-3">
          <ProviderMark id={mark} className="size-8 rounded-sm text-xs" />
          <div className="min-w-0">
            <p className="text-sm font-medium break-all text-text-main">{address}</p>
            <p className="text-[12.5px] text-text-muted">{kind}</p>
            <div className="mt-1 sm:hidden">{status}</div>
          </div>
        </div>
      </TableCell>
      <TableCell className="text-text-subtle max-md:hidden">{access}</TableCell>
      <TableCell className="text-text-subtle max-md:hidden">{synced}</TableCell>
      <TableCell className="max-sm:hidden">{status}</TableCell>
      <TableCell className="pr-0">
        <div className="flex flex-wrap items-center justify-end gap-1">{actions}</div>
      </TableCell>
    </TableRow>
  );
}

function ManageButton({ address, onClick }: { address: string; onClick: () => void }) {
  const t = useT('mailbox');
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      aria-label={t('accounts.manageLabel', { address })}
      onClick={onClick}
    >
      {t('accounts.manage')}
    </Button>
  );
}

function ConnectionRow({
  organizationId,
  connection,
  mailbox,
  connectors,
  now,
  onManage,
}: {
  organizationId: number;
  connection: ExternalMailConnection;
  mailbox: Mailbox | undefined;
  connectors: readonly ExternalMailConnector[] | undefined;
  /** When the connection was read, which its last sync is told relative to. */
  now: number;
  onManage: () => void;
}) {
  const t = useT('mailbox');
  const relative = useRelativeTimeFormat();
  const absolute = useDateTimeFormat();
  const reconnect = useBeginExternalAuthorization(organizationId, { returnTo: 'accounts' });
  const address = connection.account_address;
  const how = reconnectKind(connection.provider, connectors);
  const label = displayExternalProviderLabel(connection.provider, address);
  const provider = label === connection.provider ? providerName(label) : label;
  const synced = connection.last_synced_at ? new Date(connection.last_synced_at) : null;

  let reconnectAction: ReactNode = null;
  if (connection.status === 'needs_reconnect' && how === 'password') {
    reconnectAction = (
      <Button asChild size="sm" variant="outline">
        <Link
          href={reconnectHref(organizationId, connection.id)}
          aria-label={t('accounts.reconnectLabel', { address })}
        >
          {t('accounts.reconnect')}
        </Link>
      </Button>
    );
  } else if (connection.status === 'needs_reconnect' && how === 'oauth') {
    reconnectAction = (
      <Button
        type="button"
        size="sm"
        variant="outline"
        loading={reconnect.isPending}
        aria-label={t('accounts.reconnectLabel', { address })}
        onClick={() =>
          reconnect.begin({
            kind: 'reconnect',
            provider: connection.provider,
            connectionId: connection.id,
          })
        }
      >
        {t('accounts.reconnect')}
      </Button>
    );
  }

  return (
    <AccountRow
      mark={connection.provider}
      address={address}
      kind={how === 'password' ? t('accounts.appPassword', { provider }) : provider}
      access={
        mailbox
          ? t(canComposeFrom(mailbox) ? 'accounts.access.readSend' : 'accounts.access.read')
          : null
      }
      synced={
        synced ? (
          <time dateTime={synced.toISOString()} title={absolute.format(synced)}>
            {relativeTime(relative, synced.getTime(), now)}
          </time>
        ) : (
          t('accounts.neverSynced')
        )
      }
      status={
        <StatusDot tone={STATUS_TONE[connection.status]}>
          {t(`accounts.status.${connection.status}`)}
        </StatusDot>
      }
      actions={
        <>
          {reconnect.error ? (
            <span role="alert" className="text-xs whitespace-normal text-error">
              {t('external.connect.failed')}
            </span>
          ) : null}
          {reconnectAction}
          <ManageButton address={address} onClick={onManage} />
        </>
      }
    />
  );
}

function ZmailRow({ mailbox, onManage }: { mailbox: Mailbox; onManage: () => void }) {
  const t = useT('mailbox');
  const options = usePublicMailboxOptions();
  const free = options.data?.claimed_mailbox_id === mailbox.id;
  return (
    <AccountRow
      mark="zmail"
      address={mailbox.address}
      kind={t(free ? 'accounts.freeAddress' : 'accounts.zmailAddress')}
      access={t(canComposeFrom(mailbox) ? 'accounts.access.readSend' : 'accounts.access.read')}
      synced={t('accounts.live')}
      status={<StatusDot tone="good">{t('accounts.status.zmail')}</StatusDot>}
      actions={<ManageButton address={mailbox.address} onClick={onManage} />}
    />
  );
}

/** Claiming the free address while the caller has none, or where the one they have lives. */
function FreeAddress({ organizationId }: { organizationId: number }) {
  const t = useT('mailbox');
  const { data: options } = usePublicMailboxOptions();
  if (!options) return null;
  if (options.enabled && options.claimed_count < options.limit_per_user) {
    return (
      <PageSection
        title={t('accounts.claim.title', { domain: options.domains[0] ?? 'zmail.im' })}
        description={t('accounts.claim.description')}
      >
        <ClaimPublicMailboxCard
          options={options}
          organizationId={organizationId}
          variant="inline"
          className="max-w-[460px]"
          // The new address shows in the list above, so there is nowhere to go.
          onClaimed={() => undefined}
        />
      </PageSection>
    );
  }
  const elsewhere = options.claimed_organization_id;
  if (!options.claimed_address || elsewhere === null || elsewhere === organizationId) return null;
  return (
    <PageNote>
      {t('accounts.claim.elsewhere', { address: options.claimed_address })}{' '}
      <Link
        href={mailOrganizationHref(ROUTES.CONSOLE.MAILBOXES, elsewhere)}
        className="rounded-sm font-medium text-text-main underline underline-offset-4 focus-ring"
      >
        {t('accounts.claim.open')}
      </Link>
    </PageNote>
  );
}

/** Signatures belong to a mailbox, so with several the caller first says whose. */
function SignatureAction({
  mailboxes,
  onEdit,
}: {
  mailboxes: readonly Mailbox[];
  onEdit: (mailboxId: number) => void;
}) {
  const t = useT('mailbox');
  if (mailboxes.length === 1) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => onEdit(mailboxes[0].id)}>
        {t('accounts.signature.edit')}
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          {t('accounts.signature.choose')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {mailboxes.map(mailbox => (
          <DropdownMenuItem key={mailbox.id} onSelect={() => onEdit(mailbox.id)}>
            {mailbox.address}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
