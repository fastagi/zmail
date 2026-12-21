'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Check, Users } from 'lucide-react';

import { EntryHeading, entryLinkClassName } from '@/components/features/site/entry-frame';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { isWebFeatureEnabled } from '@/config/features';
import { ROUTES } from '@/constants/routes';
import { useCurrentUser } from '@/features/auth/store/auth-store';
import { usePublicMailboxOptions } from '@/features/mailbox/hooks/use-public-mailbox';
import { SpaceTile } from '@/features/organization/components/space-tile';
import { TeamSetupForm } from '@/features/organization/components/team-setup-card';
import { useEnsurePersonalOrganization } from '@/features/organization/hooks/use-organizations';
import { resolveOrganizationErrorKey } from '@/features/organization/utils/organization-error';
import { spaceHref } from '@/features/organization/utils/space-href';
import { useT } from '@/i18n';

/**
 * A new account's first choice: read their own mail in the personal space, or set up a team.
 * Either can be done later, and an invited person is pointed at their invitation instead.
 */
export function FirstRun() {
  const t = useT('organization');
  const router = useRouter();
  const user = useCurrentUser();
  const personal = useEnsurePersonalOrganization();
  // The free address is offered only where the deployment gives them out.
  const publicMailbox = usePublicMailboxOptions({ enabled: isWebFeatureEnabled('mailbox') });

  const openPersonal = () =>
    personal.mutate(undefined, { onSuccess: space => router.push(spaceHref(space)) });

  return (
    <div className="flex flex-col gap-[18px]">
      <EntryHeading title={t('firstRun.title')} description={t('firstRun.description')} />
      <div className="grid gap-5 md:grid-cols-2">
        <Choice
          tile={
            <SpaceTile personal name={user?.name || user?.email || 'Zmail'} className="size-10" />
          }
          title={t('firstRun.personal.title')}
          description={t('firstRun.personal.description')}
          points={[
            t('firstRun.personal.connect'),
            ...(publicMailbox.data?.enabled ? [t('firstRun.personal.claim')] : []),
            t('firstRun.personal.private'),
          ]}
        >
          {personal.error ? (
            <Alert variant="destructive" className="mb-3">
              <AlertCircle aria-hidden="true" className="size-4" />
              <AlertDescription>{t(resolveOrganizationErrorKey(personal.error))}</AlertDescription>
            </Alert>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="w-full"
            loading={personal.isPending}
            onClick={openPersonal}
          >
            {t('firstRun.personal.open')}
          </Button>
        </Choice>
        <Choice
          tile={
            <span className="flex size-10 items-center justify-center rounded-[11px] bg-[#E6EEF9] text-[#1F4B99] dark:bg-[#1F4B99]/30 dark:text-[#B9CFF3]">
              <Users className="size-5" aria-hidden="true" />
            </span>
          }
          title={t('firstRun.team.title')}
          description={t('firstRun.team.description')}
          points={[
            t('firstRun.team.share'),
            t('firstRun.team.send'),
            t('firstRun.team.access'),
          ]}
        >
          <TeamSetupForm
            showInvitedHint={false}
            onCreated={team => router.push(spaceHref(team))}
          />
        </Choice>
      </div>
      <p className="text-[13.5px] leading-5 text-text-muted">
        {t('firstRun.invited')}{' '}
        <Link href={ROUTES.CONSOLE.ACCOUNT_SPACES} className={entryLinkClassName}>
          {t('firstRun.invitedLink')}
        </Link>
      </p>
    </div>
  );
}

function Choice({
  tile,
  title,
  description,
  points,
  children,
}: {
  tile: ReactNode;
  title: string;
  description: string;
  points: readonly string[];
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3.5 rounded-[18px] bg-bg-surface p-5 shadow-hairline sm:p-7">
      {tile}
      <h2 className="mt-1 text-[19px] leading-6 font-semibold tracking-[-0.02em]">{title}</h2>
      <p className="text-sm leading-[21px] text-text-muted">{description}</p>
      <ul className="mb-2 flex flex-col gap-2.5 text-[13.5px] leading-5">
        {points.map(point => (
          <li key={point} className="flex gap-2.5">
            <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            <span>{point}</span>
          </li>
        ))}
      </ul>
      <div className="mt-auto">{children}</div>
    </section>
  );
}
