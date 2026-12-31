'use client';

import { AdminPage } from '@/features/mailbox/components/admin/admin-page';
import { TeamMembers } from '@/features/organization/components/team-members';
import { TeamSettings } from '@/features/organization/components/team-settings';
import { useT } from '@/i18n';

/** The active team's Members page. */
export function TeamMembersPage() {
  const t = useT('organization');
  return (
    <AdminPage title={t('team.membersTitle')} description={t('team.membersDescription')}>
      {organization => <TeamMembers organizationId={organization.id} />}
    </AdminPage>
  );
}

/** The active team's Team settings page. */
export function TeamSettingsPage() {
  const t = useT('organization');
  return (
    <AdminPage title={t('team.settingsTitle')} description={t('team.settingsIntro')}>
      {organization => <TeamSettings organizationId={organization.id} />}
    </AdminPage>
  );
}
