import { redirect } from 'next/navigation';

import { ROUTES } from '@/constants/routes';

/** Where each tab of the former settings page went. */
const destinations = new Map<string, string>([
  ['profile', ROUTES.CONSOLE.ACCOUNT_PROFILE],
  ['organizations', ROUTES.CONSOLE.ACCOUNT_SPACES],
  ['preferences', ROUTES.CONSOLE.ACCOUNT_PREFERENCES],
  ['notifications', ROUTES.CONSOLE.ACCOUNT_NOTIFICATIONS],
  ['security', ROUTES.CONSOLE.ACCOUNT_SECURITY],
  ['mail-clients', ROUTES.CONSOLE.ACCOUNT_APPS],
  ['api', `${ROUTES.CONSOLE.DEVELOPERS}?tab=api-keys`],
]);

/** Keeps old links working, including those in mail the API has sent. */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  redirect(
    (typeof tab === 'string' ? destinations.get(tab) : undefined) ?? ROUTES.CONSOLE.ACCOUNT_PROFILE
  );
}
