'use client';

import { lazy, Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import { PageHeader, PageNote } from '@/components/common/page';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { isWebFeatureEnabled } from '@/config/features';
import { CreateOrganizationInvitationDialog } from '@/features/organization/components/create-organization-invitation-dialog';
import {
  OrganizationInvitations,
  summarizeInvitations,
} from '@/features/organization/components/organization-invitations';
import { OrganizationMembers } from '@/features/organization/components/organization-members';
import { TeamContext, TeamPageSkeleton } from '@/features/organization/components/team-page-state';
import {
  useOrganizationInvitations,
  useOrganizationMembers,
} from '@/features/organization/hooks/use-organizations';
import type { OrganizationContext } from '@/features/organization/types';
import { useT } from '@/i18n';

const PermissionManagement = lazy(async () => {
  const feature = await import('@/features/permission/components/permission-management');
  return { default: feature.PermissionManagement };
});

const RosterImportButton = lazy(async () => {
  const feature = await import('@/features/mailbox/components/admin/roster-import-dialog');
  return { default: feature.RosterImportButton };
});

const MemberMailboxAddresses = lazy(async () => {
  const feature = await import('@/features/mailbox/components/admin/member-mailbox-addresses');
  return { default: feature.MemberMailboxAddresses };
});

const MemberWelcomePanel = lazy(async () => {
  const feature = await import('@/features/mailbox/components/admin/member-welcome-panel');
  return { default: feature.MemberWelcomePanel };
});

/** A team's people: who is in it, who was invited, and what each role can do. */
export function TeamMembers({ organizationId }: { organizationId: number }) {
  const t = useT('organization');
  return (
    <TeamContext organizationId={organizationId} title={t('team.membersTitle')}>
      {context => <TeamPeople context={context} />}
    </TeamContext>
  );
}

const tabValues = ['members', 'invitations', 'permissions'] as const;
type TabValue = (typeof tabValues)[number];

function TeamPeople({ context }: { context: OrganizationContext }) {
  const t = useT('organization');
  const organizationId = context.organization_id;
  const members = useOrganizationMembers(organizationId);
  // The page admits only owners and admins; nobody else is shown invitations either way.
  const canManage = context.role === 'owner' || context.role === 'admin';
  const invitations = useOrganizationInvitations(organizationId, canManage);
  const permissionEnabled = isWebFeatureEnabled('permission');
  const mailboxEnabled = isWebFeatureEnabled('mailbox');

  // `?tab=invitations`, from the getting-started checklist, opens straight on inviting. A later
  // link to it on this page, such as from the roster import, switches the tab too.
  const requested = useSearchParams()?.get('tab') ?? null;
  const tabFor = (value: string | null): TabValue =>
    tabValues.find(
      item =>
        item === value &&
        (item !== 'permissions' || permissionEnabled) &&
        (item !== 'invitations' || canManage)
    ) ?? 'members';
  const [tab, setTab] = useState<string>(() => tabFor(requested));
  const [seen, setSeen] = useState(requested);
  if (requested !== seen) {
    setSeen(requested);
    if (requested !== null) setTab(tabFor(requested));
  }

  const waiting = invitations.data ? summarizeInvitations(invitations.data.items).waiting : 0;

  return (
    <>
      <PageHeader title={t('team.membersTitle')} description={t('team.membersDescription')}>
        {mailboxEnabled && canManage ? (
          <Suspense fallback={null}>
            <RosterImportButton organizationId={organizationId} />
          </Suspense>
        ) : null}
        {canManage ? <CreateOrganizationInvitationDialog organizationId={organizationId} /> : null}
      </PageHeader>

      <Tabs value={tab} onValueChange={setTab} className="gap-5">
        <TabsList className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="members">
            {t('tabs.members')}
            <TabCount value={members.data?.meta.total} />
          </TabsTrigger>
          {canManage ? (
            <TabsTrigger value="invitations">
              {t('tabs.invitations')}
              <TabCount value={waiting} />
            </TabsTrigger>
          ) : null}
          {permissionEnabled ? (
            <TabsTrigger value="permissions">{t('tabs.permissions')}</TabsTrigger>
          ) : null}
        </TabsList>

        <TabsContent value="members" className="space-y-6">
          <OrganizationMembers
            context={context}
            memberMailboxes={
              mailboxEnabled
                ? member => (
                    <Suspense fallback={null}>
                      <MemberMailboxAddresses
                        organizationId={organizationId}
                        userId={member.user_id}
                      />
                    </Suspense>
                  )
                : undefined
            }
          />
          <PageNote>{t('team.membersNote')}</PageNote>
        </TabsContent>

        {canManage ? (
          <TabsContent value="invitations" className="space-y-8">
            <OrganizationInvitations organizationId={organizationId} />
            {mailboxEnabled ? (
              <Suspense fallback={null}>
                <MemberWelcomePanel organizationId={organizationId} />
              </Suspense>
            ) : null}
          </TabsContent>
        ) : null}

        {permissionEnabled ? (
          <TabsContent value="permissions">
            <Suspense fallback={<TeamPageSkeleton />}>
              <PermissionManagement context={context} />
            </Suspense>
          </TabsContent>
        ) : null}
      </Tabs>
    </>
  );
}

function TabCount({ value }: { value: number | undefined }) {
  return value ? <span className="font-mono text-[11.5px] font-normal tabular-nums">{value}</span> : null;
}
