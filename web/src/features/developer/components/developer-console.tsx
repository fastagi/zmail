'use client';

import {
  ArrowRight,
  FileCode2,
  History,
  KeyRound,
  PlugZap,
  Rocket,
  ShieldCheck,
  Webhook,
  type LucideIcon,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { isWebFeatureEnabled } from '@/config/features';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LazyApiKeyPanel } from '@/features/api-key/components/api-key-panel-lazy';
import { QuickStartTab } from '@/features/developer/components/quick-start-tab';
import { DeveloperAccessRequired } from '@/features/developer/components/developer-access-required';
import { useDeveloperTab } from '@/features/developer/hooks/use-developer-tab';
import {
  DEVELOPER_MODES,
  developerTabs,
  type DeveloperMode,
  type DeveloperTab,
} from '@/features/developer/types';
import {
  MailOrganizationBoundary,
  MailPageHeader,
  OrganizationLostState,
} from '@/features/mailbox/components/mail-organization';
import { EmptyState, ErrorAlert } from '@/features/mailbox/components/mail-shared';
import {
  mailOrganizationHref,
  useMailOrganization,
  type MailOrganization,
} from '@/features/mailbox/hooks/use-mail-organization';
import type { MailboxDomain } from '@/features/mailbox/types';
import { useMailboxDomains } from '@/features/mailbox/hooks/use-mailbox';
import { isOrganizationLost, resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

const TAB_ICONS: Record<DeveloperTab, LucideIcon> = {
  start: Rocket,
  'api-keys': KeyRound,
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
 * The developer console: API keys, transactional mail for the team's own backend, and webhooks.
 * The tab and the key mode live in the URL. Each tab follows its own grant, so a member with only
 * API keys sees only those; the transactional tabs also need transactional mail on the instance.
 */
export function DeveloperConsole() {
  const t = useT('developer');
  const scope = useMailOrganization();
  return (
    <div className="flex flex-col gap-6">
      {scope.status === 'ready' ? null : (
        <MailPageHeader title={t('title')} description={t('description')} />
      )}
      <MailOrganizationBoundary scope={scope}>
        {organization => <DeveloperWorkspace organization={organization} />}
      </MailOrganizationBoundary>
    </div>
  );
}

function DeveloperWorkspace({ organization }: { organization: MailOrganization }) {
  const t = useT('developer');
  const tabs = developerTabs({
    developer: organization.features.developer,
    apiKeys: organization.features.api_keys,
    // The Webhooks tab is the webhook feature's UI: hidden, with its messages, while it is off.
    webhookEnabled: isWebFeatureEnabled('webhook'),
  });
  const { tab, mode, setTab, setMode } = useDeveloperTab(tabs);
  if (tabs.length === 0) return <DeveloperAccessRequired />;

  const panel = (item: DeveloperTab): ReactNode => {
    switch (item) {
      case 'api-keys':
        return <LazyApiKeyPanel />;
      case 'webhooks':
        return (
          <DeveloperWebhooksTab
            organizationId={organization.id}
            canManage={organization.canManage}
          />
        );
      case 'start':
        return (
          <TransactionalTab organization={organization}>
            {domains => <QuickStartTab organization={organization} mode={mode} domains={domains} />}
          </TransactionalTab>
        );
      case 'templates':
        return (
          <TransactionalTab organization={organization}>
            {() => <TransactionalTemplatesTab organization={organization} />}
          </TransactionalTab>
        );
      case 'logs':
        return (
          <TransactionalTab organization={organization}>
            {() => <SendLogTab organization={organization} />}
          </TransactionalTab>
        );
      case 'limits':
        return (
          <TransactionalTab organization={organization}>
            {domains => <LimitsTab organization={organization} domains={domains} />}
          </TransactionalTab>
        );
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <MailPageHeader title={t('title')} description={t('description')}>
        {tab === 'api-keys' || tab === 'webhooks' ? null : (
          <ModeSwitch mode={mode} onMode={setMode} />
        )}
      </MailPageHeader>
      <Tabs
        value={tab}
        onValueChange={value => setTab(value as DeveloperTab)}
        className="flex flex-col gap-6"
      >
        <TabsList className="max-w-full justify-start overflow-x-auto">
          {tabs.map(item => {
            const Icon = TAB_ICONS[item];
            return (
              <TabsTrigger key={item} value={item} className="flex-none">
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                {t(`tabs.${item}`)}
              </TabsTrigger>
            );
          })}
        </TabsList>
        {tabs.map(item => (
          <TabsContent key={item} value={item} className="min-w-0">
            {panel(item)}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

/** Which keys the transactional tabs are about, with what that means. */
function ModeSwitch({
  mode,
  onMode,
}: {
  mode: DeveloperMode;
  onMode: (mode: DeveloperMode) => void;
}) {
  const t = useT('developer');
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-xs text-text-muted">
        {t(mode === 'live' ? 'mode.liveHint' : 'mode.testHint')}
      </span>
      <div
        role="group"
        aria-label={t('mode.label')}
        className="inline-flex rounded-xl bg-tray p-[3px]"
      >
        {DEVELOPER_MODES.map(item => (
          <Button
            key={item}
            type="button"
            size="sm"
            variant={mode === item ? 'secondary' : 'ghost'}
            aria-pressed={mode === item}
            className="h-7 px-3 text-xs"
            onClick={() => onMode(item)}
          >
            {t(`mode.${item}`)}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** A tab that needs the sending domains, and transactional mail turned on for the instance. */
function TransactionalTab({
  organization,
  children,
}: {
  organization: MailOrganization;
  children: (domains: readonly MailboxDomain[]) => ReactNode;
}) {
  const t = useT('developer');
  const tm = useT('mailbox');
  const domains = useMailboxDomains(organization.id);

  if (domains.isPending) return <TabLoading />;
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
          organization.features.api_keys ? (
            <Button asChild size="sm" variant="outline">
              <Link
                href={`${mailOrganizationHref(ROUTES.CONSOLE.DEVELOPERS, organization.id)}&tab=api-keys`}
              >
                {t('disabled.apiKeyAction')}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </Button>
          ) : undefined
        }
      />
    );
  }
  return <>{children(domains.data)}</>;
}
