'use client';

import { createContext, useContext, type ReactNode } from 'react';
import Link from 'next/link';
import { Building2, ShieldAlert } from 'lucide-react';

import { PageHeader } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/constants/routes';
import { EmptyState, ErrorAlert } from '@/features/mailbox/components/mail-shared';
import type {
  MailOrganization,
  MailOrganizationScope,
} from '@/features/mailbox/hooks/use-mail-organization';
import { useT } from '@/i18n';

const MailOrganizationContext = createContext<number | null>(null);

/** The organization every mailbox request below `MailOrganizationBoundary` acts in. */
export function useMailOrganizationId(): number {
  const organizationId = useContext(MailOrganizationContext);
  if (organizationId === null) {
    throw new Error('useMailOrganizationId must be used inside MailOrganizationBoundary');
  }
  return organizationId;
}

/** The frame of a mail page: centered, with the console's page padding. */
export const mailPageClassName =
  'flex w-full flex-col gap-6 px-4 py-6 sm:px-8 lg:px-11 lg:pt-9 lg:pb-8';

/** Title of a mail page. The space it belongs to shows in the console's sidebar. */
export function MailPageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  scope?: MailOrganizationScope;
  children?: ReactNode;
}) {
  return (
    <PageHeader title={title} description={description}>
      {children}
    </PageHeader>
  );
}

/**
 * Renders a mail page for the chosen organization, or says why there is none: the list is
 * loading, could not be loaded, or the user belongs to no organization. The content is remounted
 * when the organization changes, so nothing of the previous one stays on screen.
 */
export function MailOrganizationBoundary({
  scope,
  children,
}: {
  scope: MailOrganizationScope;
  children: (organization: MailOrganization) => ReactNode;
}) {
  const t = useT('mailbox');
  if (scope.status === 'loading') {
    return (
      <div className="space-y-4" aria-hidden="true">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (scope.status === 'error') {
    return (
      <ErrorAlert
        message={t('organization.loadFailed')}
        retryLabel={t('actions.retry')}
        onRetry={scope.retry}
      />
    );
  }
  if (scope.status === 'empty') {
    return (
      <EmptyState
        icon={<Building2 className="size-5" aria-hidden="true" />}
        title={t('organization.emptyTitle')}
        description={t('organization.empty')}
        action={<OrganizationsLink />}
      />
    );
  }
  return (
    <MailOrganizationContext.Provider key={scope.organization.id} value={scope.organization.id}>
      {children(scope.organization)}
    </MailOrganizationContext.Provider>
  );
}

/** Shown when the API no longer finds the organization: the member was removed from it. */
export function OrganizationLostState() {
  const t = useT('mailbox');
  return (
    <EmptyState
      icon={<ShieldAlert className="size-5" aria-hidden="true" />}
      title={t('organization.lostTitle')}
      description={t('errors.organizationNotFound')}
      action={<OrganizationsLink />}
    />
  );
}

function OrganizationsLink() {
  const t = useT('mailbox');
  return (
    <Button asChild size="sm" variant="outline">
      <Link href={ROUTES.CONSOLE.ORGANIZATIONS}>{t('organization.open')}</Link>
    </Button>
  );
}
