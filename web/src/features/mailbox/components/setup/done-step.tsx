'use client';

import Link from 'next/link';
import { Check, Circle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import { useMailboxMembers } from '@/features/mailbox/hooks/use-mailbox';
import type { MailDomain, Mailbox } from '@/features/mailbox/types';
import type { SetupFacts } from '@/features/mailbox/utils/setup-step';
import { useT } from '@/i18n';
import { cn } from '@/utils';

import type { GoToStep } from './company-mail-setup';
import { StepScreen } from './setup-frame';

/** Screen 10: what has really happened, and no more than that. */
export default function DoneStep({
  domain,
  mailboxes,
  facts,
  go,
}: {
  domain: MailDomain;
  mailboxes: readonly Mailbox[];
  facts: SetupFacts;
  go: GoToStep;
}) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const shared = mailboxes.find(mailbox => mailbox.type === 'shared');
  const access = useMailboxMembers(organizationId, shared?.id ?? 0, shared !== undefined);
  const people = access.data?.filter(member => member.permission !== 'view').length;
  const address = shared?.address ?? '';
  const receives = domain.capability === 'send_receive';

  const results = [
    {
      key: 'receives',
      title: t('setup.done.receives'),
      done: receives && facts.received,
      note: t(
        !receives
          ? 'setup.done.receivesLater'
          : facts.received
            ? 'setup.done.receivesDone'
            : 'setup.done.receivesNot'
      ),
    },
    {
      key: 'sends',
      title: t('setup.done.sends'),
      done: facts.sent,
      note: t(facts.sent ? 'setup.done.sendsDone' : 'setup.done.sendsNot'),
    },
    {
      key: 'people',
      title: t('setup.done.people'),
      done: (people ?? 0) > 1,
      note: !shared
        ? t('setup.done.peopleNone')
        : people === undefined
          ? access.isPending
            ? ''
            : t('setup.done.peopleUnknown', { address })
          : people > 1
            ? t('setup.done.peopleDone', { count: people, address })
            : t('setup.done.peopleOne', { address }),
    },
  ];
  const remaining = results.filter(result => !result.done).length;
  const tested = facts.sent && (facts.received || !receives);
  const inbox = mailOrganizationHref(ROUTES.CONSOLE.MAILBOXES, organizationId);
  const next = [
    ['setup.done.nextSignature', ROUTES.CONSOLE.ADMIN_MAILBOXES],
    ['setup.done.nextInvite', ROUTES.CONSOLE.ADMIN_MEMBERS],
    ['setup.done.nextPhone', ROUTES.CONSOLE.ACCOUNT_APPS],
  ] as const;

  return (
    <StepScreen
      title={
        remaining === 0
          ? t('setup.done.title', { domain: domain.name })
          : t('setup.done.partial', { remaining })
      }
      actions={
        tested && !receives ? (
          <>
            <Button type="button" onClick={() => go('switch')}>
              {t('setup.done.toSwitch')}
            </Button>
            <Button asChild variant="outline">
              <Link href={inbox}>{t('setup.done.openInbox')}</Link>
            </Button>
          </>
        ) : tested ? (
          <Button asChild>
            <Link href={inbox}>{t('setup.done.openInbox')}</Link>
          </Button>
        ) : (
          <>
            <Button type="button" onClick={() => go('test')}>
              {t('setup.done.finishTest')}
            </Button>
            <Button asChild variant="outline">
              <Link href={inbox}>{t('setup.done.openInbox')}</Link>
            </Button>
          </>
        )
      }
    >
      <ul className="divide-y divide-dashed divide-border-main border-y border-border-main">
        {results.map(result => (
          <li
            key={result.key}
            data-done={result.done}
            className="flex items-start gap-3 py-3.5 text-sm"
          >
            <span
              aria-hidden="true"
              className={cn('mt-0.5', result.done ? 'text-success' : 'text-text-faint')}
            >
              {result.done ? <Check className="size-4" /> : <Circle className="size-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium text-text-main">{result.title}</p>
              <p className="break-words text-text-muted">{result.note}</p>
            </div>
            <span className="label-mono shrink-0 pt-0.5 text-text-muted">
              {t(result.done ? 'setup.done.stateDone' : 'setup.done.stateNot')}
            </span>
          </li>
        ))}
      </ul>
      <section className="space-y-1">
        <h2 id="setup-next" className="text-sm font-medium">
          {t('setup.done.nextTitle')}
        </h2>
        <ul aria-labelledby="setup-next" className="flex flex-wrap gap-x-5">
          {next.map(([label, path]) => (
            <li key={label}>
              <Link
                href={mailOrganizationHref(path, organizationId)}
                className="inline-flex min-h-10 items-center rounded-md text-sm underline underline-offset-4 focus-ring"
              >
                {t(label)}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </StepScreen>
  );
}
