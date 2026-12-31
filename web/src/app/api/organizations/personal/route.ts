import {
  ensurePersonalOrganizationRoute,
  privateOrganizationResponse,
} from '@/features/organization/server/organization-route';

export const runtime = 'nodejs';

export async function PUT(request: Request) {
  return privateOrganizationResponse(await ensurePersonalOrganizationRoute(request));
}
