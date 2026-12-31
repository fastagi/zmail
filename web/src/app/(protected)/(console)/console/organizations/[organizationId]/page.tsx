import { notFound } from 'next/navigation';

import { isWebFeatureEnabled } from '@/config/features';
import { OrganizationRedirect } from '@/features/organization/components/organization-redirect';
import { organizationRouteIdSchema } from '@/features/organization/schemas';

interface OrganizationPageProps {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Links to the former organization page move on to the team's members or settings. */
export default async function OrganizationPage({ params, searchParams }: OrganizationPageProps) {
  if (!isWebFeatureEnabled('organization')) notFound();
  const result = organizationRouteIdSchema.safeParse((await params).organizationId);
  if (!result.success) notFound();
  const { tab } = await searchParams;

  return (
    <OrganizationRedirect
      organizationId={result.data}
      tab={typeof tab === 'string' ? tab : undefined}
    />
  );
}
