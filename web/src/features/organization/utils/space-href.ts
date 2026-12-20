import { ROUTES } from '@/constants/routes';
import type { Organization } from '@/features/organization/types';

/** Where a space opens: the personal one on its inbox, a team on its overview. */
export function spaceHref(space: Pick<Organization, 'id' | 'kind'>): string {
  const path = space.kind === 'personal' ? ROUTES.CONSOLE.MAILBOXES : ROUTES.CONSOLE.HOME;
  return `${path}?org=${space.id}`;
}
