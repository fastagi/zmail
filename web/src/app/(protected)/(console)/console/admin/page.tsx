import { ROUTES } from '@/constants/routes';

import { redirectKeepingOrg, type OrgSearchParams } from './org-redirect';

/** Managing a team opens on its members. */
export default async function AdminPage({ searchParams }: OrgSearchParams) {
  await redirectKeepingOrg(ROUTES.CONSOLE.ADMIN_MEMBERS, searchParams);
}
