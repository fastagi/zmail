'use client';

import type { ReactNode } from 'react';
import { notFound, usePathname } from 'next/navigation';

import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/constants/routes';
import { ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { useMailOrganization } from '@/features/mailbox/hooks/use-mail-organization';
import { useT } from '@/i18n';

/**
 * Guards a team's management pages, which the console's sidebar lists. Members of the chosen
 * organization get the console's 404, since the area does not exist for them; the API remains the
 * authority for every request.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const t = useT();
  const pathname = usePathname();
  const scope = useMailOrganization();

  if (scope.status === 'loading') {
    return (
      <div className="w-full space-y-4 px-4 py-6 sm:px-6" aria-hidden="true">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (scope.status === 'error') {
    return (
      <div className="w-full px-4 py-6 sm:px-6">
        <ErrorAlert
          message={t('mailbox.organization.loadFailed')}
          retryLabel={t('mailbox.actions.retry')}
          onRetry={scope.retry}
        />
      </div>
    );
  }
  // Without an organization the pages explain that themselves.
  // The setup tells a member whom to ask, so a link a colleague shared still leads somewhere.
  if (
    scope.status === 'ready' &&
    !scope.organization.canManage &&
    pathname !== ROUTES.CONSOLE.ADMIN_SETUP
  ) {
    notFound();
  }

  return children;
}
