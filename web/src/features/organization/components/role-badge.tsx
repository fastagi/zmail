'use client';

import { Badge } from '@/components/ui/badge';
import type { OrganizationRole } from '@/features/organization/types';
import { useT } from '@/i18n';

/** What a member may do in a team, the owner standing out. */
export function RoleBadge({ role }: { role: OrganizationRole }) {
  const t = useT('organization');
  return <Badge variant={role === 'owner' ? 'info' : 'secondary'}>{t(`roles.${role}`)}</Badge>;
}
