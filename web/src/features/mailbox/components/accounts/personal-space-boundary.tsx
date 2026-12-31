'use client';

import type { ReactNode } from 'react';
import { UserRound } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { MailOrganizationBoundary } from '@/features/mailbox/components/mail-organization';
import { EmptyState } from '@/features/mailbox/components/mail-shared';
import type { MailOrganizationScope } from '@/features/mailbox/hooks/use-mail-organization';
import {
  useEnsurePersonalOrganization,
  useOrganizations,
  usePersonalOrganizationFailed,
} from '@/features/organization/hooks/use-organizations';
import { useHydrated } from '@/features/organization/hooks/use-spaces';
import { effectiveMemberFeatures } from '@/features/organization/utils/member-features';
import { useT } from '@/i18n';

/**
 * Renders a page of the caller's personal space, whichever space the console was in; the console
 * layout moves its sidebar there. `header` shows until the space is known.
 */
export function PersonalSpaceBoundary({
  header,
  children,
}: {
  header: ReactNode;
  children: (organizationId: number) => ReactNode;
}) {
  const t = useT('mailbox');
  const organizations = useOrganizations();
  const hydrated = useHydrated();
  const ensure = useEnsurePersonalOrganization();
  const failed = usePersonalOrganizationFailed();
  const items = organizations.data?.items;
  const personal = items?.find(item => item.kind === 'personal');

  // The console opens a missing personal space by itself; until that is refused this is loading.
  if (hydrated && items && !personal && (failed || ensure.isError)) {
    return (
      <>
        {header}
        <EmptyState
          icon={<UserRound className="size-5" aria-hidden="true" />}
          title={t('accounts.personal.title')}
          description={t('accounts.personal.failed')}
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={ensure.isPending}
              onClick={() => ensure.mutate()}
            >
              {t('accounts.personal.open')}
            </Button>
          }
        />
      </>
    );
  }

  let scope: MailOrganizationScope = { status: 'loading' };
  if (hydrated && items && personal) {
    scope = {
      status: 'ready',
      organization: {
        id: personal.id,
        name: personal.name,
        personal: true,
        canManage: personal.role === 'owner' || personal.role === 'admin',
        features: effectiveMemberFeatures(personal.role, personal.features),
      },
      organizations: items,
      select: () => undefined,
    };
  } else if (hydrated && organizations.error) {
    scope = { status: 'error', retry: () => void organizations.refetch() };
  }
  return (
    <>
      {scope.status === 'ready' ? null : header}
      <MailOrganizationBoundary scope={scope}>{({ id }) => children(id)}</MailOrganizationBoundary>
    </>
  );
}
