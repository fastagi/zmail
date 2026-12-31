'use client';

import { lazy, Suspense, useId, useState, type FormEvent } from 'react';
import { AlertCircle } from 'lucide-react';
import { toast } from 'sonner';

import { PageHeader, PageSection, SettingRow } from '@/components/common/page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { isWebFeatureEnabled } from '@/config/features';
import { LeaveTeamDialog } from '@/features/organization/components/leave-team-dialog';
import { TeamContext, TeamPageSkeleton } from '@/features/organization/components/team-page-state';
import { TransferOwnershipDialog } from '@/features/organization/components/transfer-ownership-dialog';
import { useUpdateOrganization } from '@/features/organization/hooks/use-organizations';
import { updateOrganizationSchema } from '@/features/organization/schemas';
import type { OrganizationContext } from '@/features/organization/types';
import {
  hasOrganizationFieldError,
  resolveOrganizationErrorKey,
} from '@/features/organization/utils/organization-error';
import { useT } from '@/i18n';

const OrganizationSettingPanel = lazy(async () => {
  const feature = await import('@/features/setting/components/organization-setting-panel');
  return { default: feature.OrganizationSettingPanel };
});

const OrganizationUsagePanel = lazy(async () => {
  const feature = await import('@/features/usage/components/usage-panel');
  return { default: feature.OrganizationUsagePanel };
});

/** A team's name, defaults, and usage, then handing it over or leaving it. */
export function TeamSettings({ organizationId }: { organizationId: number }) {
  const t = useT('organization');
  return (
    <TeamContext organizationId={organizationId} title={t('team.settingsTitle')}>
      {context => <TeamSettingsForm context={context} />}
    </TeamContext>
  );
}

function TeamSettingsForm({ context }: { context: OrganizationContext }) {
  const t = useT('organization');
  const common = useT('common');
  const id = useId();
  const organizationId = context.organization_id;
  const update = useUpdateOrganization(organizationId);
  const [name, setName] = useState(context.organization_name);
  const [clientError, setClientError] = useState<string>();
  const canManage = context.role === 'owner' || context.role === 'admin';

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = updateOrganizationSchema.safeParse({ name });
    if (!parsed.success) {
      setClientError(t('nameInvalid'));
      return;
    }
    setClientError(undefined);
    update.mutate(parsed.data, {
      onSuccess: organization => {
        setName(organization.name);
        toast.success(t('updateSuccess'));
      },
    });
  };

  const nameError =
    clientError ?? (hasOrganizationFieldError(update.error, 'name') ? t('nameInvalid') : undefined);

  return (
    <>
      <PageHeader
        title={t('team.settingsTitle')}
        description={t('team.settingsDescription', { name: context.organization_name })}
      >
        {canManage ? (
          <Button
            type="submit"
            form={`${id}-form`}
            loading={update.isPending}
            disabled={name.trim() === context.organization_name}
          >
            {common('save')}
          </Button>
        ) : null}
      </PageHeader>

      <form
        id={`${id}-form`}
        onSubmit={submit}
        className="w-full max-w-[440px] space-y-4"
        aria-busy={update.isPending}
      >
        {update.error ? (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" className="size-4" />
            <AlertDescription>{t(resolveOrganizationErrorKey(update.error))}</AlertDescription>
          </Alert>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor={`${id}-name`}>{t('name')}</Label>
          <Input
            id={`${id}-name`}
            name="name"
            autoComplete="organization"
            required
            minLength={2}
            maxLength={200}
            value={name}
            errorText={nameError}
            disabled={!canManage || update.isPending}
            onChange={event => {
              setName(event.target.value);
              setClientError(undefined);
              update.reset();
            }}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-slug`}>{t('slug')}</Label>
          <Input
            id={`${id}-slug`}
            value={context.organization_slug}
            aria-describedby={`${id}-slug-hint`}
            disabled
            readOnly
          />
          <p id={`${id}-slug-hint`} className="text-[13px] text-text-muted">
            {t('team.slugFixed')}
          </p>
        </div>
      </form>

      {isWebFeatureEnabled('setting') ? (
        <Suspense fallback={<TeamPageSkeleton />}>
          <OrganizationSettingPanel organizationId={organizationId} canManage={canManage} />
        </Suspense>
      ) : null}

      {isWebFeatureEnabled('usage') && canManage ? (
        <Suspense fallback={<TeamPageSkeleton />}>
          <OrganizationUsagePanel organizationId={organizationId} />
        </Suspense>
      ) : null}

      <TeamOwnership context={context} />
    </>
  );
}

/** The owner hands the team over before leaving; everyone else can just leave. */
function TeamOwnership({ context }: { context: OrganizationContext }) {
  const t = useT('organization');
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  if (context.role === 'owner') {
    return (
      <PageSection title={t('team.ownership')}>
        <SettingRow title={t('transferOwnership')} description={t('team.transferHint')}>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
            {t('transferOwnership')}
          </Button>
        </SettingRow>
        <TransferOwnershipDialog
          organizationId={context.organization_id}
          open={open}
          onClose={close}
        />
      </PageSection>
    );
  }
  return (
    <PageSection title={t('team.membership')}>
      <SettingRow
        title={t('leaveOrganizationTitle')}
        description={t('leaveOrganizationDescription')}
      >
        <Button type="button" size="sm" variant="destructive" onClick={() => setOpen(true)}>
          {t('leaveOrganization')}
        </Button>
      </SettingRow>
      <LeaveTeamDialog
        organizationId={context.organization_id}
        name={context.organization_name}
        open={open}
        onClose={close}
      />
    </PageSection>
  );
}
