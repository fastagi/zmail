'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/constants/routes';
import { useOrganizationContext } from '@/features/organization/hooks/use-organizations';

/** Where a tab of the former organization page lives now, for someone who manages the team. */
export function organizationTabHref(organizationId: number, tab?: string): string {
  const { ADMIN_MEMBERS, ADMIN_SETTINGS } = ROUTES.CONSOLE;
  if (tab === 'members') return `${ADMIN_MEMBERS}?org=${organizationId}`;
  if (tab === 'invitations' || tab === 'permissions') {
    return `${ADMIN_MEMBERS}?org=${organizationId}&tab=${tab}`;
  }
  return `${ADMIN_SETTINGS}?org=${organizationId}`;
}

/**
 * Keeps links to the former organization page working. Owners and admins go to the team's pages;
 * everyone else, including someone no longer in the team, goes to their own list of spaces.
 */
export function OrganizationRedirect({
  organizationId,
  tab,
}: {
  organizationId: number;
  tab?: string;
}) {
  const router = useRouter();
  const { data, error } = useOrganizationContext(organizationId);
  const canManage = data?.role === 'owner' || data?.role === 'admin';
  const target = canManage
    ? organizationTabHref(organizationId, tab)
    : data || error
      ? ROUTES.CONSOLE.ACCOUNT_SPACES
      : null;

  useEffect(() => {
    if (target) router.replace(target);
  }, [router, target]);

  return (
    <div className="w-full space-y-4 px-4 py-6 sm:px-8 lg:px-11 lg:pt-9" aria-hidden="true">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
