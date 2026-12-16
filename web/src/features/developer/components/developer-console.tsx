'use client';

import {
  ArrowRight,
  FileCode2,
  History,
  PlugZap,
  Rocket,
  ShieldCheck,
  Webhook,
  type LucideIcon,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { isWebFeatureEnabled } from '@/config/features';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { QuickStartTab } from '@/features/developer/components/quick-start-tab';
import { useDeveloperTab } from '@/features/developer/hooks/use-developer-tab';
import { DEVELOPER_MODES, developerTabs, type DeveloperTab } from '@/features/developer/types';
import {
  MailOrganizationBoundary,
  MailPageHeader,
  OrganizationLostState,
} from '@/features/mailbox/components/mail-organization';
import { EmptyState, ErrorAlert } from '@/features/mailbox/components/mail-shared';
import {
  useMailOrganization,
  type MailOrganization,
} from '@/features/mailbox/hooks/use-mail-organization';
import type { MailboxDomain } from '@/features/mailbox/types';
import { useMailboxDomains } from '@/features/mailbox/hooks/use-mailbox';
import { isOrganizationLost, resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const TAB_ICONS: Record<DeveloperTab, LucideIcon> = {
  start: Rocket,
  templates: FileCode2,
  logs: History,
  limits: ShieldCheck,
  webhooks: Webhook,
};

function TabLoading() {
  return <Skeleton className="h-72 w-full" aria-hidden="true" />;
}

// Every tab but the quick start loads on first open, keeping the console's first load small.
const TransactionalTemplatesTab = dynamic(
  () =>
    import('@/features/developer/components/transactional-templates-tab').then(
      module => module.TransactionalTemplatesTab
    ),
  { loading: TabLoading }
);
const SendLogTab = dynamic(
  () => import('@/features/developer/components/send-log-tab').then(module => module.SendLogTab),
  { loading: TabLoading }
);
const LimitsTab = dynamic(
  () => import('@/features/developer/components/limits-tab').then(module => module.LimitsTab),
  { loading: TabLoading }
);
const DeveloperWebhooksTab = dynamic(
  () =>
    import('@/features/developer/components/developer-webhooks-tab').then(
      module => module.DeveloperWebhooksTab
    ),
  { loading: TabLoading }
);

/**
 * The developer console: transactional mail for the organization's own backend. The tab and the
 * key mode live in the URL. It shows only while the instance has transactional mail enabled.
 */
export function DeveloperConsole() {
  const t = useT('developer');
  const scope = useMailOrganization();
  return (
    <div className="space-y-5">
      <MailPageHeader title={t('title')} description={t('description')} scope={scope} />
      <MailOrganizationBoundary scope={scope}>
        {organization => <DeveloperWorkspace organization={organization} />}
      </MailOrganizationBoundary>
    </div>
  );
}

function DeveloperWorkspace({ organization }: { organization: MailOrganization }) {
  const t = useT('developer');
  const tm = useT('mailbox');
  const domains = useMailboxDomains(organization.id);

  if (domains.isPending) {
    return (
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-8" aria-hidden="true">
        <Skeleton className="h-10 w-full lg:h-64 lg:w-52 lg:shrink-0" />
        <Skeleton className="h-72 min-w-0 flex-1" />
      </div>
    );
  }
  if (domains.error || !domains.data) {
    if (isOrganizationLost(domains.error)) return <OrganizationLostState />;
    return (
      <ErrorAlert
        message={tm(resolveMailboxErrorKey(domains.error))}
        retryLabel={tm('actions.retry')}
        onRetry={() => void domains.refetch()}
      />
    );
  }
  if (!domains.data.some(domain => domain.transactional_enabled)) {
    return (
      <EmptyState
        icon={<PlugZap className="size-5" aria-hidden="true" />}
        title={t('disabled.title')}
        description={t('disabled.description')}
        action={
          <Button asChild size="sm" variant="outline">
            <Link href="/console/settings?tab=api">
              {t('disabled.apiKeyAction')}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </Button>
        }
      />
    );
  }
  return <DeveloperTabs organization={organization} domains={domains.data} />;
}

function DeveloperTabs({
  organization,
  domains,
}: {
  organization: MailOrganization;
  domains: readonly MailboxDomain[];
}) {
  const t = useT('developer');
  // The Webhooks tab is the webhook feature's UI: hidden, with its messages, while it is off.
  const tabs = developerTabs(isWebFeatureEnabled('webhook'));
  const { tab, mode, setTab, setMode } = useDeveloperTab(tabs);

  return (
    <Tabs
      value={tab}
      onValueChange={value => setTab(value as DeveloperTab)}
      className="flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-8"
    >
      <aside className="flex flex-col gap-3 lg:sticky lg:top-6 lg:w-52 lg:shrink-0 lg:gap-4 lg:border-r lg:border-border/60 lg:pr-5">
        <TabsList
          className={cn(
            'flex h-auto w-full items-center justify-start gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1',
            'lg:flex-col lg:items-stretch lg:gap-1 lg:overflow-visible lg:rounded-none lg:bg-transparent lg:p-0'
          )}
        >
          {tabs.map(item => {
            const Icon = TAB_ICONS[item];
            return (
              <TabsTrigger
                key={item}
                value={item}
                className={cn(
                  'relative h-8 flex-none justify-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium',
                  'text-muted-foreground hover:text-foreground',
                  'data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-pill',
                  'lg:h-9 lg:w-full lg:justify-start lg:gap-2.5 lg:rounded-lg lg:px-3 lg:py-2 lg:font-normal',
                  'lg:hover:bg-accent/50 lg:hover:text-foreground',
                  'lg:data-[state=active]:bg-accent lg:data-[state=active]:font-medium lg:data-[state=active]:text-foreground lg:data-[state=active]:shadow-none lg:data-[state=active]:ring-0',
                  'lg:before:absolute lg:before:inset-y-1.5 lg:before:left-0 lg:before:w-0.5 lg:before:rounded-full lg:before:bg-transparent lg:data-[state=active]:before:bg-primary'
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                {t(`tabs.${item}`)}
              </TabsTrigger>
            );
          })}
        </TabsList>
        <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-col lg:items-stretch lg:gap-2 lg:border-t lg:border-border/60 lg:pt-4">
          <div
            role="group"
            aria-label={t('mode.label')}
            className="inline-flex rounded-lg border bg-muted/40 p-0.5 lg:grid lg:grid-cols-2"
          >
            {DEVELOPER_MODES.map(item => (
              <Button
                key={item}
                type="button"
                size="sm"
                variant={mode === item ? 'secondary' : 'ghost'}
                aria-pressed={mode === item}
                className="h-7 px-3 text-xs lg:w-full"
                onClick={() => setMode(item)}
              >
                {t(`mode.${item}`)}
              </Button>
            ))}
          </div>
          <span className="hidden text-xs leading-relaxed text-muted-foreground sm:inline lg:block">
            {t(mode === 'live' ? 'mode.liveHint' : 'mode.testHint')}
          </span>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        {tabs.map(item => (
          <TabsContent key={item} value={item} className="mt-0">
            {item === 'start' ? (
              <QuickStartTab organization={organization} mode={mode} domains={domains} />
            ) : item === 'templates' ? (
              <TransactionalTemplatesTab organization={organization} />
            ) : item === 'logs' ? (
              <SendLogTab organization={organization} />
            ) : item === 'limits' ? (
              <LimitsTab organization={organization} domains={domains} />
            ) : (
              <DeveloperWebhooksTab organizationId={organization.id} />
            )}
          </TabsContent>
        ))}
      </div>
    </Tabs>
  );
}
