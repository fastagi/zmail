'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, User, Users, type LucideIcon } from 'lucide-react';

import { EntryHeading, entryLinkClassName } from '@/components/features/site/entry-frame';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { isWebFeatureEnabled } from '@/config/features';
import { ROUTES } from '@/constants/routes';
import { usePublicMailboxOptions } from '@/features/mailbox/hooks/use-public-mailbox';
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
  const personal = useEnsurePersonalOrganization();
  // The free address is offered only where the deployment gives them out.
  const publicMailbox = usePublicMailboxOptions({ enabled: isWebFeatureEnabled('mailbox') });

  const openPersonal = () =>
    personal.mutate(undefined, { onSuccess: space => router.push(spaceHref(space)) });

  return (
    <>
      <EntryHeading
        title={t('firstRun.title')}
        description={t('firstRun.description')}
        className="px-5 py-12 sm:px-10 sm:pt-16"
      />
      <div className="grid border-y border-border-main md:grid-cols-2">
        <Choice
          icon={User}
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
          icon={Users}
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
      <p className="px-5 py-6 text-sm leading-6 text-text-muted sm:px-10">
        {t('firstRun.invited')}{' '}
        <Link href={ROUTES.CONSOLE.ACCOUNT_SPACES} className={entryLinkClassName}>
          {t('firstRun.invitedLink')}
        </Link>
      </p>
    </>
  );
}

function Choice({
  icon: Icon,
  title,
  description,
  points,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  points: readonly string[];
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col border-border-main px-5 py-8 not-last:border-b sm:px-10 md:not-last:border-r md:not-last:border-b-0">
      <Icon className="size-5 text-brand" strokeWidth={1.75} aria-hidden="true" />
      <h2 className="mt-6 text-2xl leading-8 font-medium tracking-[-0.03em]">{title}</h2>
      <p className="mt-1.5 text-[15px] leading-6 text-text-muted">{description}</p>
      <ul className="mt-6 mb-8 text-sm leading-5">
        {points.map(point => (
          <li key={point} className="border-t border-dashed border-border-main py-3">
            {point}
          </li>
        ))}
      </ul>
      <div className="mt-auto">{children}</div>
    </section>
  );
}
