'use client';

import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { ChevronRight, PenLine, UserPlus } from 'lucide-react';

import { PageBody, PageHeader, PageSection } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/constants/routes';
import { ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { COMPOSE_PARAM, COMPOSE_RESUME } from '@/features/mailbox/components/mailbox-params';
import { OnboardingChecklist } from '@/features/mailbox/components/onboarding-checklist';
import {
  useExternalMailConnections,
  useExternalMailConnectors,
} from '@/features/mailbox/hooks/use-external-mail';
import { useInboxCounts, useInboxTimezone } from '@/features/mailbox/hooks/use-inbox';
import {
  mailOrganizationHref,
  useMailOrganization,
  type MailOrganization,
} from '@/features/mailbox/hooks/use-mail-organization';
import {
  MAIL_STATS_DAYS,
  useMailboxDomains,
  useMailboxes,
  useMailDomains,
  useMailStats,
} from '@/features/mailbox/hooks/use-mailbox';
import { useMailboxDirectory } from '@/features/mailbox/hooks/use-mailbox-admin';
import { MAIL_DOMAIN_MAX_PER_ORGANIZATION } from '@/features/mailbox/schemas';
import type { MailDayStats } from '@/features/mailbox/types';
import { emailLogSearch } from '@/features/mailbox/utils/email-log-view';
import { useOrganizationInvitations } from '@/features/organization/hooks/use-organizations';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const UserUsagePanel = lazy(async () => ({
  default: (await import('@/features/usage/components/usage-panel')).UserUsagePanel,
}));

/** An open invitation this close to its end is worth sending again. */
const invitationNoticeMs = 48 * 60 * 60_000;

/** A team's home: what needs someone today, the week's sending, usage, and the setup guide. */
export function TeamOverview({ showUsage }: { showUsage: boolean }) {
  const t = useT('console');
  const tCommon = useT('common');
  const scope = useMailOrganization();

  if (scope.status === 'ready' && !scope.organization.personal) {
    return (
      <TeamOverviewContent
        key={scope.organization.id}
        organization={scope.organization}
        showUsage={showUsage}
      />
    );
  }
  return (
    <PageBody>
      <PageHeader title={t('home.overview.title')} description={t('home.overview.description')} />
      {scope.status === 'error' ? (
        <ErrorAlert
          message={t('home.overview.loadFailed')}
          retryLabel={tCommon('retry')}
          onRetry={scope.retry}
        />
      ) : scope.status === 'empty' ? (
        <OnboardingChecklist />
      ) : (
        // Loading, or the personal space on its way to its inbox.
        <Skeleton className="h-40 w-full" aria-hidden="true" />
      )}
    </PageBody>
  );
}

function TeamOverviewContent({
  organization,
  showUsage,
}: {
  organization: MailOrganization;
  showUsage: boolean;
}) {
  const t = useT('console');
  const { id, canManage } = organization;
  const mailboxes = useMailboxes(id);
  const canSend = mailboxes.data?.some(mailbox => mailbox.access.send) ?? false;
  // Without a mailbox there is nothing to report yet, so setting up comes first.
  const setupFirst = mailboxes.data?.length === 0;

  return (
    <PageBody className="gap-8">
      <PageHeader title={organization.name} description={t('home.overview.description')}>
        {canManage ? (
          <Button asChild variant="outline">
            <Link href={mailOrganizationHref(ROUTES.CONSOLE.ADMIN_MEMBERS, id)}>
              <UserPlus className="size-4" aria-hidden="true" />
              {t('home.overview.invite')}
            </Link>
          </Button>
        ) : null}
        {canSend ? (
          <Button asChild>
            <Link
              href={`${mailOrganizationHref(ROUTES.CONSOLE.MAILBOXES, id)}&${COMPOSE_PARAM}=${COMPOSE_RESUME}`}
            >
              <PenLine className="size-4" aria-hidden="true" />
              {t('home.overview.compose')}
            </Link>
          </Button>
        ) : null}
      </PageHeader>
      {setupFirst ? <OnboardingChecklist /> : null}
      <Attention organizationId={id} canManage={canManage} />
      <div
        className={cn(
          'grid divide-y divide-border-main rounded-md border border-border-main',
          canManage && 'lg:grid-cols-[1.5fr_1fr] lg:divide-x lg:divide-y-0'
        )}
      >
        <WeekChart organizationId={id} />
        {canManage ? <TeamUsage organizationId={id} /> : null}
      </div>
      {setupFirst ? null : <OnboardingChecklist />}
      {showUsage ? <AccountUsage /> : null}
    </PageBody>
  );
}

interface AttentionItem {
  key: string;
  title: string;
  hint: string;
  action: string;
  href: string;
}

/** The team's own domains; read only where the instance lets a team connect one. */
function useTeamDomains(organizationId: number, canManage: boolean) {
  const base = useMailboxDomains(organizationId);
  const enabled = canManage && (base.data?.some(item => item.custom_domains_enabled) ?? false);
  return { base, enabled, domains: useMailDomains(organizationId, enabled) };
}

function Attention({ organizationId, canManage }: { organizationId: number; canManage: boolean }) {
  const t = useT('console');
  const tCommon = useT('common');
  const [now] = useState(() => Date.now());
  const timezone = useInboxTimezone();
  const counts = useInboxCounts(organizationId, timezone.zone, { enabled: timezone.ready });
  const stats = useMailStats(organizationId, MAIL_STATS_DAYS);
  const { base, enabled: domainsEnabled, domains } = useTeamDomains(organizationId, canManage);
  const invitations = useOrganizationInvitations(organizationId, canManage);
  const connectors = useExternalMailConnectors(organizationId);
  const externalMail = (connectors.data?.length ?? 0) > 0;
  const connections = useExternalMailConnections(organizationId, { enabled: externalMail });

  const checks = [
    counts,
    stats,
    connectors,
    ...(canManage ? [base, invitations] : []),
    ...(domainsEnabled ? [domains] : []),
    ...(externalMail ? [connections] : []),
  ];
  const failed = checks.filter(check => check.isError);

  const inboxHref = mailOrganizationHref(ROUTES.CONSOLE.MAILBOXES, organizationId);
  const domainsHref = mailOrganizationHref(ROUTES.CONSOLE.MAIL_DOMAIN, organizationId);
  const items: AttentionItem[] = [];

  for (const connection of connections.data ?? []) {
    if (connection.status !== 'needs_reconnect') continue;
    items.push({
      key: `connection-${connection.id}`,
      title: t('home.overview.attention.reconnect', { address: connection.account_address }),
      hint: t('home.overview.attention.reconnectHint'),
      action: t('home.overview.attention.openInbox'),
      href: inboxHref,
    });
  }
  for (const domain of domains.data ?? []) {
    // A running setup finishes by itself.
    if (domain.setting_up) continue;
    const broken = domain.records.filter(record => record.status !== 'ok').length;
    const key = `domain-${domain.id}`;
    if (domain.zone?.status === 'pending') {
      items.push({
        key,
        title: t('home.overview.attention.zone', { domain: domain.name }),
        hint: t('home.overview.attention.zoneHint'),
        action: t('home.overview.attention.viewDomain'),
        href: domainsHref,
      });
    } else if (broken > 0) {
      items.push({
        key,
        title: t('home.overview.attention.records', { domain: domain.name, count: broken }),
        hint: t('home.overview.attention.recordsHint'),
        action: t('home.overview.attention.fixRecords'),
        href: domainsHref,
      });
    } else if (domain.status !== 'verified') {
      items.push({
        key,
        title: t('home.overview.attention.unverified', { domain: domain.name }),
        hint: t('home.overview.attention.unverifiedHint'),
        action: t('home.overview.attention.viewDomain'),
        href: domainsHref,
      });
    }
  }
  const undelivered = (stats.data ?? []).reduce((sum, day) => sum + day.failed, 0);
  if (undelivered > 0) {
    items.push({
      key: 'failed',
      title: t('home.overview.attention.failed', { count: undelivered }),
      hint: t('home.overview.attention.failedHint'),
      action: t('home.overview.attention.viewFailed'),
      href: `${ROUTES.CONSOLE.EMAILS}${emailLogSearch({ status: 'failed', page: 1 }, organizationId)}`,
    });
  }
  const unread = counts.data?.views.all_unread ?? 0;
  if (unread > 0) {
    items.push({
      key: 'unread',
      title: t('home.overview.attention.unread', { count: unread }),
      hint: t('home.overview.attention.unreadHint'),
      action: t('home.overview.attention.openInbox'),
      href: inboxHref,
    });
  }
  const expiring = (canManage ? (invitations.data?.items ?? []) : []).filter(invitation => {
    const left = new Date(invitation.expires_at).getTime() - now;
    return invitation.status === 'pending' && left > 0 && left <= invitationNoticeMs;
  });
  if (expiring.length > 0) {
    items.push({
      key: 'invitations',
      title:
        expiring.length === 1
          ? t('home.overview.attention.invitation', { email: expiring[0].email })
          : t('home.overview.attention.invitations', { count: expiring.length }),
      hint: t('home.overview.attention.invitationHint'),
      action: t('home.overview.attention.manageInvitations'),
      href: mailOrganizationHref(ROUTES.CONSOLE.ADMIN_MEMBERS, organizationId),
    });
  }

  let body: ReactNode = null;
  if (checks.some(check => check.isPending)) {
    body = <Skeleton className="h-24 w-full" aria-hidden="true" />;
  } else if (items.length > 0) {
    body = (
      <ul>
        {items.map(item => (
          <li
            key={item.key}
            className="flex flex-col items-start gap-3 border-b border-dashed border-border-main py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-5"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium break-words text-text-main">{item.title}</p>
              <p className="mt-0.5 text-[13px] text-text-muted">{item.hint}</p>
            </div>
            <Button asChild size="sm" variant="outline" className="shrink-0">
              <Link href={item.href}>{item.action}</Link>
            </Button>
          </li>
        ))}
      </ul>
    );
  } else if (failed.length === 0) {
    body = (
      <p className="border-b border-border-main py-3.5 text-sm text-text-muted">
        {t('home.overview.attention.clear')}
      </p>
    );
  }

  return (
    <PageSection title={t('home.overview.attention.title')} className="space-y-1">
      {body}
      {failed.length > 0 ? (
        <ErrorAlert
          message={t('home.overview.attention.incomplete')}
          retryLabel={tCommon('retry')}
          onRetry={() => failed.forEach(check => void check.refetch())}
        />
      ) : null}
    </PageSection>
  );
}

/** One cell of the overview; neighbouring cells share a line. */
function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="min-w-0 px-5 py-[18px]">
      <div className="flex items-center justify-between gap-4">
        <h2 className="label-mono text-text-muted">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function WeekChart({ organizationId }: { organizationId: number }) {
  const t = useT('console');
  const tCommon = useT('common');
  const locale = useLocale();
  const stats = useMailStats(organizationId, MAIL_STATS_DAYS);
  const format = useMemo(
    () => ({
      number: new Intl.NumberFormat(locale),
      weekday: new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }),
      date: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }),
    }),
    [locale]
  );
  const days = stats.data;
  const total = (key: 'sent' | 'failed' | 'received') =>
    format.number.format((days ?? []).reduce((sum, day) => sum + day[key], 0));
  const peak = Math.max(1, ...(days ?? []).map(day => day.sent));
  const bar = (day: MailDayStats, index: number) => {
    const date = new Date(`${day.day}T00:00:00Z`);
    const label = t('home.overview.stats.day', {
      day: format.date.format(date),
      sent: day.sent,
      failed: day.failed,
      received: day.received,
    });
    return (
      <div key={day.day} className="flex min-w-0 flex-1 flex-col gap-2 text-center">
        <div role="img" aria-label={label} title={label} className="flex min-h-0 flex-1 items-end">
          <span
            className={cn(
              'w-full',
              index === (days?.length ?? 0) - 1 ? 'bg-block' : 'bg-border-strong'
            )}
            style={{ height: day.sent === 0 ? 2 : `${Math.max(4, (day.sent / peak) * 100)}%` }}
          />
        </div>
        <span className="label-mono truncate text-text-muted" aria-hidden="true">
          {format.weekday.format(date)}
        </span>
      </div>
    );
  };

  return (
    <Panel
      title={t('home.overview.stats.title')}
      action={
        <Link
          href={mailOrganizationHref(ROUTES.CONSOLE.EMAILS, organizationId)}
          className="shrink-0 rounded-md text-[13px] font-medium text-text-subtle focus-ring hover:text-text-main"
        >
          {t('home.overview.stats.log')}
        </Link>
      }
    >
      {stats.isPending ? (
        <Skeleton className="mt-4 h-44 w-full" aria-hidden="true" />
      ) : stats.isError || !days ? (
        <div className="mt-4">
          <ErrorAlert
            message={t('home.overview.loadFailed')}
            retryLabel={tCommon('retry')}
            onRetry={() => void stats.refetch()}
          />
        </div>
      ) : (
        <>
          <p className="mt-1 text-[13px] text-text-muted tabular-nums">
            {t('home.overview.stats.summary', {
              sent: total('sent'),
              failed: total('failed'),
              received: total('received'),
            })}
          </p>
          <div
            role="group"
            aria-label={t('home.overview.stats.chart')}
            className="mt-4 flex h-[150px] gap-2 sm:gap-3.5"
          >
            {days.map(bar)}
          </div>
        </>
      )}
    </Panel>
  );
}

/** How much of the team's limits is used. The API tells owners and admins only. */
function TeamUsage({ organizationId }: { organizationId: number }) {
  const t = useT('console');
  const tCommon = useT('common');
  const directory = useMailboxDirectory(organizationId, {});
  const { domains } = useTeamDomains(organizationId, true);
  const meta = directory.data?.meta;

  return (
    <Panel title={t('home.overview.usage.title')}>
      {directory.isPending ? (
        <Skeleton className="mt-4 h-32 w-full" aria-hidden="true" />
      ) : directory.isError || !meta ? (
        <div className="mt-4">
          <ErrorAlert
            message={t('home.overview.loadFailed')}
            retryLabel={tCommon('retry')}
            onRetry={() => void directory.refetch()}
          />
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-[18px]">
          <Meter
            label={t('home.overview.usage.sends')}
            used={meta.sent_last_24h}
            limit={meta.daily_send_limit}
          />
          <Meter
            label={t('home.overview.usage.mailboxes')}
            used={meta.mailbox_count}
            limit={meta.max_mailboxes}
          />
          {domains.data ? (
            <Meter
              label={t('home.overview.usage.domains')}
              used={domains.data.length}
              limit={MAIL_DOMAIN_MAX_PER_ORGANIZATION}
            />
          ) : null}
        </div>
      )}
    </Panel>
  );
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const t = useT('console');
  const number = new Intl.NumberFormat(useLocale());
  const value = t('home.overview.usage.value', {
    used: number.format(used),
    limit: number.format(limit),
  });
  return (
    <div>
      <div className="flex justify-between gap-3 text-[13.5px]">
        <span className="text-text-main">{label}</span>
        <span className="label-mono text-text-muted">{value}</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-valuetext={value}
        className="mt-2 h-1 bg-border-main"
      >
        <div
          className={cn('h-full', used >= limit ? 'bg-error' : 'bg-block')}
          style={{ width: `${Math.min(100, (used / limit) * 100)}%` }}
        />
      </div>
    </div>
  );
}

/** The signed-in person's own API and AI usage, read only once someone opens it. */
function AccountUsage() {
  const t = useT('console');
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-md text-[13px] font-medium text-text-subtle focus-ring hover:text-text-main"
        onClick={() => setOpen(value => !value)}
      >
        <ChevronRight
          className={cn('size-3.5 transition-transform', open && 'rotate-90')}
          aria-hidden="true"
        />
        {t('home.overview.usage.account')}
      </button>
      {open ? (
        <div className="mt-3">
          <Suspense fallback={<Skeleton className="h-40 w-full" aria-hidden="true" />}>
            <UserUsagePanel />
          </Suspense>
        </div>
      ) : null}
    </section>
  );
}
