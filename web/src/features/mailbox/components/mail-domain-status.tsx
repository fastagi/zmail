'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Code2, Globe } from 'lucide-react';

import { PageSection, SettingRow } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/constants/routes';
import { StatusDot } from '@/features/mailbox/components/admin/parts';
import {
  MailOrganizationBoundary,
  MailPageHeader,
  OrganizationLostState,
  useMailOrganizationId,
} from '@/features/mailbox/components/mail-organization';
import { ConnectedDomains } from '@/features/mailbox/components/mail-domains';
import { EmptyState, ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { useMailboxDomains } from '@/features/mailbox/hooks/use-mailbox';
import { useMailOrganization } from '@/features/mailbox/hooks/use-mail-organization';
import { isOrganizationLost, resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

/**
 * Domain console for an organization: connect its own domain and follow it to verified, then the
 * shared domain its mailboxes use until then, with the organization's limits. Server settings and
 * Cloudflare account steps belong to the operator and never show here.
 */
export function MailDomainStatus() {
  const t = useT('mailbox');
  const scope = useMailOrganization();
  return (
    <>
      <MailPageHeader title={t('domain.title')} description={t('domain.description')} />
      <MailOrganizationBoundary scope={scope}>
        {organization => <DomainStatus canManage={organization.canManage} />}
      </MailOrganizationBoundary>
    </>
  );
}

function DomainStatus({ canManage }: { canManage: boolean }) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const domains = useMailboxDomains(organizationId);

  if (domains.isPending) {
    return (
      <div className="space-y-4" aria-hidden="true">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (isOrganizationLost(domains.error)) return <OrganizationLostState />;
  if (domains.error || !domains.data) {
    return (
      <ErrorAlert
        message={t(resolveMailboxErrorKey(domains.error))}
        retryLabel={t('actions.retry')}
        onRetry={() => void domains.refetch()}
      />
    );
  }
  const domain = domains.data.find(item => item.kind === 'shared') ?? domains.data[0];
  if (!domain) {
    return (
      <EmptyState
        icon={<Globe className="size-5" aria-hidden="true" />}
        title={t('domain.emptyTitle')}
        description={t('domain.empty')}
      />
    );
  }

  const delivering = domain.provider !== 'log';
  const providerLabelKey =
    domain.provider === 'ses'
      ? 'domain.providerSes'
      : domain.provider === 'cloudflare'
        ? 'domain.providerCloudflare'
        : 'domain.providerLog';

  return (
    <>
      <ConnectedDomains
        enabled={domain.custom_domains_enabled}
        ownDNS={domain.custom_domain_mode === 'own_dns'}
        canManage={canManage}
      />

      <PageSection
        title={
          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="break-all">{domain.domain}</span>
            <span className="label-mono font-normal text-text-muted">
              {t('domain.sharedBadge')}
            </span>
          </span>
        }
        description={t('domain.sharedDescription', { domain: domain.domain })}
      >
        <dl className="grid gap-px rounded-md border border-border-main bg-border-main sm:grid-cols-2 xl:grid-cols-4">
          <Fact
            label={t('domain.sending')}
            hint={delivering ? undefined : t('domain.providerHintLog')}
          >
            <StateBadge good={delivering} testId="mail-domain-provider">
              {t(providerLabelKey)}
            </StateBadge>
          </Fact>
          <Fact
            label={t('domain.inbound')}
            hint={domain.inbound_enabled ? undefined : t('domain.inboundHintDisabled')}
          >
            <StateBadge good={domain.inbound_enabled} testId="mail-domain-inbound">
              {t(domain.inbound_enabled ? 'domain.inboundEnabled' : 'domain.inboundDisabled')}
            </StateBadge>
          </Fact>
          <Fact label={t('domain.maxMailboxes')}>
            {t('domain.maxMailboxesValue', { count: domain.max_mailboxes })}
          </Fact>
          <Fact label={t('domain.dailySendLimit')}>
            {t('domain.dailySendLimitValue', { count: domain.daily_send_limit })}
          </Fact>
        </dl>
      </PageSection>

      <SettingRow title={t('domain.apiTitle')} description={t('domain.apiDescription')}>
        <Button asChild size="sm" variant="outline">
          <Link href={ROUTES.CONSOLE.DEVELOPERS}>
            <Code2 className="size-4" aria-hidden="true" />
            {t('domain.apiOpen')}
          </Link>
        </Button>
      </SettingRow>
    </>
  );
}

function Fact({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1 bg-bg-surface px-4 py-3">
      <dt className="label-mono text-text-muted">{label}</dt>
      <dd className="text-sm text-text-main">{children}</dd>
      {hint ? <dd className="text-xs text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

function StateBadge({
  good,
  testId,
  children,
}: {
  good: boolean;
  testId: string;
  children: ReactNode;
}) {
  return (
    <StatusDot
      tone={good ? 'good' : 'waiting'}
      data-testid={testId}
      data-state={good ? 'on' : 'off'}
      className="text-sm text-text-main"
    >
      {children}
    </StatusDot>
  );
}
