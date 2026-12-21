import { ROUTES } from '@/constants/routes';

import { redirectKeepingOrg, type OrgSearchParams } from '../org-redirect';

/** Outside accounts are listed under the team's mailboxes now. */
export default async function AdminExternalConnectionsPage({ searchParams }: OrgSearchParams) {
  await redirectKeepingOrg(ROUTES.CONSOLE.ADMIN_MAILBOXES, searchParams);
}
