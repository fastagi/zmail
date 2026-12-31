'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Plug } from 'lucide-react';

import { PageHeader } from '@/components/common/page';
import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/constants/routes';
import { PersonalSpaceBoundary } from '@/features/mailbox/components/accounts/personal-space-boundary';
import { RECONNECT_PARAM } from '@/features/mailbox/components/accounts/reconnect-href';
import {
  ExternalConnectFlow,
  type ExternalConnectPreset,
} from '@/features/mailbox/components/external-connect-flow';
import { EmptyState, ErrorAlert } from '@/features/mailbox/components/mail-shared';
import {
  useExternalMailConnections,
  useExternalMailConnectors,
} from '@/features/mailbox/hooks/use-external-mail';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import { reconnectKind } from '@/features/mailbox/utils/external-mail';
import { useT } from '@/i18n';

function ConnectHeader() {
  const t = useT('mailbox');
  return (
    <PageHeader
      title={t('accounts.connect.title')}
      description={t('accounts.connect.description')}
    />
  );
}

/** Connects an outside account to the personal space, or signs in to one again. */
export function ConnectAccountPage() {
  const t = useT('mailbox');
  return (
    <>
      <Link
        href={ROUTES.CONSOLE.ACCOUNTS}
        className="-mb-2 inline-flex items-center gap-2 self-start rounded-md text-[13px] text-text-subtle focus-ring hover:text-text-main"
      >
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        {t('accounts.connect.back')}
      </Link>
      <PersonalSpaceBoundary header={<ConnectHeader />}>
        {organizationId => <Connect organizationId={organizationId} />}
      </PersonalSpaceBoundary>
    </>
  );
}

function Connect({ organizationId }: { organizationId: number }) {
  const t = useT('mailbox');
  const router = useRouter();
  const raw = useSearchParams().get(RECONNECT_PARAM) ?? '';
  const connectionId = /^[1-9]\d{0,14}$/u.test(raw) ? Number(raw) : null;
  const connectors = useExternalMailConnectors(organizationId);
  const connections = useExternalMailConnections(organizationId, {
    enabled: connectionId !== null,
  });

  if (connectors.isPending || (connectionId !== null && connections.isPending)) {
    return (
      <>
        <ConnectHeader />
        <div aria-hidden="true" className="space-y-4">
          <Skeleton className="h-9 w-full max-w-[460px]" />
          <Skeleton className="h-52 w-full" />
        </div>
      </>
    );
  }

  const bound = connections.data?.find(connection => connection.id === connectionId);
  const preset: ExternalConnectPreset | null =
    bound && reconnectKind(bound.provider, connectors.data) === 'password'
      ? {
          provider: bound.provider,
          address: bound.account_address,
          connectionId: bound.id,
        }
      : null;

  // A restore names its own provider, so it works even while the provider list is unknown.
  if (!preset && connectors.isError) {
    return (
      <>
        <ConnectHeader />
        <ErrorAlert
          message={t('accounts.connect.loadFailed')}
          retryLabel={t('actions.retry')}
          onRetry={() => void connectors.refetch()}
        />
      </>
    );
  }
  if (!preset && connectors.data?.length === 0) {
    return (
      <>
        <ConnectHeader />
        <EmptyState
          icon={<Plug className="size-5" aria-hidden="true" />}
          title={t('accounts.connect.unavailableTitle')}
          description={t('accounts.connect.unavailable')}
        />
      </>
    );
  }
  return (
    <ExternalConnectFlow
      key={preset?.connectionId ?? 'new'}
      frame="page"
      organizationId={organizationId}
      connectors={connectors.data ?? []}
      preset={preset}
      returnTo="accounts"
      onConnected={() => router.push(mailOrganizationHref(ROUTES.CONSOLE.ACCOUNTS, organizationId))}
    />
  );
}
