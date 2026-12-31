import { notFound, redirect } from 'next/navigation';

import { isWebFeatureEnabled } from '@/config/features';
import { ROUTES } from '@/constants/routes';

interface OrganizationsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** The list of teams is the Spaces page now; `accept=1`, from an invitation link, goes along. */
export default async function OrganizationsPage({ searchParams }: OrganizationsPageProps) {
  if (!isWebFeatureEnabled('organization')) notFound();
  const { accept } = await searchParams;
  redirect(`${ROUTES.CONSOLE.ACCOUNT_SPACES}${accept === '1' ? '?accept=1' : ''}`);
}
