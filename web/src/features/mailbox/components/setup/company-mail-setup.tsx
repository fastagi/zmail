'use client';

import { Fragment, lazy, Suspense, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale } from 'next-intl';

import { PageBody } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/constants/routes';
import { MailOrganizationBoundary } from '@/features/mailbox/components/mail-organization';
import { ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { memberName } from '@/features/mailbox/components/mailbox-people';
import {
  MAIL_ORGANIZATION_PARAM,
  useMailOrganization,
} from '@/features/mailbox/hooks/use-mail-organization';
import { useMailProof } from '@/features/mailbox/hooks/use-mail-proof';
import {
  useMailboxDomains,
  useMailboxes,
  useMailDomains,
} from '@/features/mailbox/hooks/use-mailbox';
import type { MailDomain, MailDomainPreview } from '@/features/mailbox/types';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import {
  chooseDomain,
  deriveStep,
  isOutsideMail,
  isSentOutside,
  isSwitching,
  mailboxesOn,
  readStep,
  resolveStep,
  setupStages,
  stageOf,
  type SetupFacts,
  type SetupStep,
} from '@/features/mailbox/utils/setup-step';
import { useOrganizationMembers } from '@/features/organization/hooks/use-organizations';
import { useT } from '@/i18n';

import { DomainStep } from './domain-step';
import { SetupFrame, SetupMovedContext, SetupNote, StepScreen } from './setup-frame';

// Each later step brings its own weight, and nobody needs all of them in one visit.
const FoundStep = lazy(() => import('./found-step'));
const RecordsStep = lazy(() => import('./records-step'));
const CheckStep = lazy(() => import('./check-step'));
const MailboxesStep = lazy(() => import('./mailboxes-step'));
const SwitchStep = lazy(() => import('./switch-step'));
const TestStep = lazy(() => import('./test-step'));
const DoneStep = lazy(() => import('./done-step'));

const DOMAIN_PARAM = 'domain';
const STEP_PARAM = 'step';

/** What screen 1 learned about a domain that is not connected yet; kept only in memory. */
export interface DomainLookup {
  name: string;
  /** Null when the lookup failed, which says nothing about the domain. */
  preview: MailDomainPreview | null;
}

/** Opens a step, for another domain when one is named. */
export type GoToStep = (step: SetupStep, domainId?: number) => void;

/**
 * The guided company mail setup for the active team, from the domain to the first answered email.
 * Members, who cannot change any of it, are told whom to ask.
 */
export function CompanyMailSetup() {
  const t = useT('mailbox');
  const scope = useMailOrganization();
  if (scope.status !== 'ready') {
    return (
      <PageBody>
        <MailOrganizationBoundary scope={scope}>{() => null}</MailOrganizationBoundary>
      </PageBody>
    );
  }
  if (!scope.organization.canManage) {
    return <AskAnAdmin organizationId={scope.organization.id} />;
  }
  if (scope.organization.personal) {
    return (
      <StepScreen
        title={t('setup.member.personalTitle')}
        description={t('setup.member.personal')}
        actions={
          <Button asChild>
            <Link href={ROUTES.CONSOLE.ACCOUNT_SPACES}>{t('setup.member.spaces')}</Link>
          </Button>
        }
      />
    );
  }
  return (
    <MailOrganizationBoundary scope={scope}>
      {organization => <TeamSetup organizationId={organization.id} />}
    </MailOrganizationBoundary>
  );
}

function AskAnAdmin({ organizationId }: { organizationId: number }) {
  const t = useT('mailbox');
  const members = useOrganizationMembers(organizationId);
  const admins = (members.data?.items ?? []).filter(member => member.role !== 'member');
  return (
    <StepScreen title={t('setup.member.title')} description={t('setup.member.blocked')}>
      {admins.length > 0 ? (
        <section className="space-y-2">
          <h2 id="setup-contacts" className="text-sm font-medium">
            {t('setup.member.contacts')}
          </h2>
          <ul
            aria-labelledby="setup-contacts"
            className="divide-y divide-dashed divide-border-main text-sm"
          >
            {admins.map(member => (
              <li key={member.user_id} className="flex justify-between gap-4 py-2.5">
                <span className="min-w-0 break-words">{memberName(member)}</span>
                <span className="text-text-muted">
                  {t(member.role === 'owner' ? 'setup.member.owner' : 'setup.member.admin')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </StepScreen>
  );
}

function TeamSetup({ organizationId }: { organizationId: number }) {
  const t = useT('mailbox');
  const router = useRouter();
  const params = useSearchParams();
  const instance = useMailboxDomains(organizationId);
  const shared = instance.data?.find(item => item.kind === 'shared') ?? instance.data?.[0];
  const enabled = shared?.custom_domains_enabled ?? false;
  const domains = useMailDomains(organizationId, enabled);
  const mailboxes = useMailboxes(organizationId);
  const [lookup, setLookup] = useState<DomainLookup | null>(null);
  // Where the visit started, worked out once: the step on screen never changes by itself.
  const [start, setStart] = useState<{ step: SetupStep; domainId: number | undefined } | null>(
    null
  );
  const [moved, setMoved] = useState(false);
  // Kept for the visit: once mail has moved, nothing on the server tells that it came from elsewhere.
  const [switchedId, setSwitchedId] = useState<number | null>(null);

  const requested = readStep(params.get(STEP_PARAM));
  const domainId = Number(params.get(DOMAIN_PARAM) ?? Number.NaN);
  const adding = (requested === 'domain' || requested === 'found') && Number.isNaN(domainId);
  const domain = adding
    ? undefined
    : chooseDomain(
        domains.data ?? [],
        Number.isNaN(domainId) ? (start?.domainId ?? null) : domainId
      );
  const own = domain ? mailboxesOn(mailboxes.data ?? [], domain.name) : [];
  // Read again and again only where the answer shows; before that, once to find the first step.
  const showsProof = ['test', 'done'].includes(requested ?? start?.step ?? '');
  const proof = useMailProof(
    organizationId,
    domain !== undefined && own.length > 0 && (start === null || showsProof)
  );
  const ids = new Set(own.map(mailbox => mailbox.id));
  const name = domain?.name ?? '';
  const facts: SetupFacts = {
    domain,
    mailboxCount: own.length,
    received: proof.inbound.some(item => isOutsideMail(item, name, ids)),
    sent: proof.outbound.some(item => isSentOutside(item, name, ids)),
  };

  const moves = domain
    ? domain.capability === 'send_only' || isSwitching(domain)
    : lookup?.preview?.suggested_capability === 'send_only';
  if (domain && moves && switchedId !== domain.id) setSwitchedId(domain.id);

  const go: GoToStep = (step, nextId) => {
    const next = new URLSearchParams({ [MAIL_ORGANIZATION_PARAM]: String(organizationId) });
    const id = nextId ?? (step === 'domain' || step === 'found' ? undefined : domain?.id);
    if (id !== undefined) next.set(DOMAIN_PARAM, String(id));
    next.set(STEP_PARAM, step);
    setMoved(true);
    router.push(`${ROUTES.CONSOLE.ADMIN_SETUP}?${next.toString()}`);
  };

  const failed = [instance, domains, mailboxes].find(query => query.isError && !query.data);
  if (failed) {
    return (
      <PageBody>
        <ErrorAlert
          message={`${t('setup.nav.loadFailed')} ${t(resolveMailboxErrorKey(failed.error))}`}
          retryLabel={t('actions.retry')}
          onRetry={() => void failed.refetch()}
        />
      </PageBody>
    );
  }
  if (instance.data && !enabled) {
    return (
      <StepScreen
        title={t('setup.domain.unavailableTitle')}
        description={t('setup.domain.unavailable')}
      />
    );
  }
  const loaded =
    instance.data !== undefined &&
    domains.data !== undefined &&
    mailboxes.data !== undefined &&
    proof.settled;
  if (loaded && start === null) setStart({ step: deriveStep(facts), domainId: domain?.id });
  if (start === null || !domains.data) return <SetupSkeleton />;

  // What a lookup found is gone after a reload; the first screen asks again.
  const wanted = requested === 'found' && !lookup ? 'domain' : (requested ?? start.step);
  const { step, blocked } = resolveStep(wanted, deriveStep(facts), facts);
  const ownDNSInstance = shared?.custom_domain_mode === 'own_dns';

  const screen = (): ReactNode => {
    if (step === 'domain' || (step === 'found' && !lookup) || !domain) {
      return step === 'found' && lookup ? (
        <FoundStep
          key={lookup.name}
          lookup={lookup}
          ownDNS={ownDNSInstance}
          onLookup={setLookup}
          go={go}
        />
      ) : (
        <DomainStep
          domains={domains.data ?? []}
          initial={lookup?.name ?? ''}
          onLookup={found => {
            setLookup(found);
            go('found');
          }}
          onResume={resumed => {
            go(
              deriveStep({
                domain: resumed,
                mailboxCount: mailboxesOn(mailboxes.data ?? [], resumed.name).length,
                received: false,
                sent: false,
              }),
              resumed.id
            );
          }}
        />
      );
    }
    const props = { domain, go };
    switch (step) {
      case 'found':
      case 'records':
        return <RecordsStep {...props} />;
      case 'check':
        return <CheckStep {...props} />;
      case 'mailboxes':
        return <MailboxesStep {...props} existing={own} />;
      case 'switch':
        return <SwitchStep {...props} mailboxCount={own.length} />;
      case 'test':
        return <TestStep {...props} mailboxes={own} />;
      case 'done':
        return <DoneStep {...props} mailboxes={own} facts={facts} />;
    }
  };

  return (
    <SetupMovedContext.Provider value={moved}>
      <SetupFrame
        organizationId={organizationId}
        stages={setupStages(moves || step === 'switch' || switchedId === domain?.id)}
        stage={stageOf(step)}
      >
        <div className="space-y-2 px-4 pt-5 empty:hidden sm:px-8 lg:px-11">
          {blocked ? <SetupNote role="status">{t('setup.nav.blocked')}</SetupNote> : null}
          {domain ? <ExpiryNote domain={domain} /> : null}
        </div>
        <Suspense fallback={<SetupSkeleton />}>
          {/* Remounted for another step or domain, so nothing typed for one shows on the other. */}
          <Fragment key={`${step}-${domain?.id ?? 0}`}>{screen()}</Fragment>
        </Suspense>
      </SetupFrame>
    </SetupMovedContext.Provider>
  );
}

function SetupSkeleton() {
  return (
    <div className="space-y-4 px-4 py-6 sm:px-8 lg:px-11" aria-hidden="true">
      <Skeleton className="h-8 w-72 max-w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

const DAY_MS = 86_400_000;
/** The API removes an own-DNS domain that never verified after this long. */
const EXPIRES_AFTER_MS = 14 * DAY_MS;
const WARN_AFTER_MS = 10 * DAY_MS;

function ExpiryNote({ domain }: { domain: MailDomain }) {
  const t = useT('mailbox');
  const locale = useLocale();
  const [now] = useState(() => Date.now());
  const created = Date.parse(domain.created_at);
  if (
    domain.dns_mode !== 'external_dns_ses' ||
    domain.verified_at !== null ||
    now - created < WARN_AFTER_MS
  ) {
    return null;
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  return (
    <SetupNote tone="warning" role="status">
      {t('setup.error.expiring', {
        domain: domain.name,
        date: date.format(created + EXPIRES_AFTER_MS),
      })}
    </SetupNote>
  );
}
