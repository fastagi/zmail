import {
  CircleCheck,
  Cloud,
  Info,
  RotateCw,
  Send,
  ShieldOff,
  TriangleAlert,
  Server,
} from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SectionCard } from '@/components/layout/section-card';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/status-badge';
import { SESAccountPanel } from '@/features/mail-providers/components/ses-account-panel';
import { SESEventsPanel } from '@/features/mail-providers/components/ses-events-panel';
import { SESIdentityCheck } from '@/features/mail-providers/components/ses-identity-check';
import {
  isMailProvidersCapabilityError,
  testSendErrorKey,
  useMailProviderTestSend,
  useOperatorMailProviders,
} from '@/features/mail-providers/hooks/use-mail-providers';
import type {
  OperatorMailProvider,
  OperatorMailProviders,
  OperatorMailProviderTestSend,
  TestableMailProvider,
} from '@/features/mail-providers/types';
import { ApiError } from '@/http/client';
import { cn } from '@/lib/cn';

const emailPattern = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/** Environment variables an operator sets to configure each provider. */
const providerVariables: Record<TestableMailProvider, readonly string[]> = {
  cloudflare: ['MAILBOX_CLOUDFLARE_ACCOUNT_ID', 'MAILBOX_CLOUDFLARE_API_TOKEN'],
  ses: ['MAILBOX_SES_REGION', 'MAILBOX_SES_ACCESS_KEY_ID', 'MAILBOX_SES_SECRET_ACCESS_KEY'],
};

export function MailProvidersPage() {
  const { t } = useTranslation();
  const providers = useOperatorMailProviders();

  return (
    <div className="page-stack">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <header className="page-header">
          <p className="page-eyebrow">{t('mailProviders.eyebrow')}</p>
          <h1>{t('mailProviders.title')}</h1>
          <p>{t('mailProviders.description')}</p>
        </header>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={providers.isFetching}
            onClick={() => void providers.refetch()}
          >
            <RotateCw aria-hidden="true" className={cn(providers.isFetching && 'animate-spin')} />
            {t('mailProviders.refresh')}
          </Button>
        </div>
      </div>

      {providers.isPending ? (
        <div className="space-y-5" aria-busy="true">
          <div className="grid gap-4 xl:grid-cols-2">
            <Skeleton className="h-52 w-full rounded-lg" />
            <Skeleton className="h-52 w-full rounded-lg" />
          </div>
          <Skeleton className="h-56 w-full rounded-lg" />
        </div>
      ) : providers.isError ? (
        <MailProvidersError
          error={providers.error}
          retrying={providers.isFetching}
          onRetry={() => void providers.refetch()}
        />
      ) : (
        <MailProvidersContent data={providers.data} />
      )}
    </div>
  );
}

function MailProvidersError({
  error,
  retrying,
  onRetry,
}: {
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (isMailProvidersCapabilityError(error)) {
    return (
      <Card className="rounded-lg py-0 shadow-xs">
        <div role="alert" className="flex items-start gap-3 p-5 text-sm">
          <ShieldOff aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div>
            <p className="font-medium">{t('mailProviders.forbidden.title')}</p>
            <p className="mt-0.5 text-muted-foreground">
              {t('mailProviders.forbidden.description')}
            </p>
          </div>
        </div>
      </Card>
    );
  }
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  return (
    <Card className="rounded-lg py-0 shadow-xs">
      <div role="alert" className="flex flex-wrap items-center gap-3 p-5 text-sm">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-danger-strong" />
        <div className="min-w-0 flex-1">
          <p className="text-destructive">{t('mailProviders.errors.unavailable')}</p>
          {requestId ? (
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              {t('mailProviders.errors.requestId', { requestId })}
            </p>
          ) : null}
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          <RotateCw aria-hidden="true" />
          {t('mailProviders.errors.retry')}
        </Button>
      </div>
    </Card>
  );
}

function MailProvidersContent({ data }: { data: OperatorMailProviders }) {
  const { t } = useTranslation();
  const deliversNothing = data.default_provider === 'log' || data.default_provider === '';

  return (
    <>
      {deliversNothing ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-border bg-muted/50 px-4 py-3.5 text-sm"
        >
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="font-medium text-foreground">{t('mailProviders.banners.logTitle')}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t('mailProviders.banners.logDescription')}
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        {data.providers.map((provider) => (
          <ProviderCard key={provider.provider} provider={provider} />
        ))}
      </div>

      <TestSendCard data={data} />
    </>
  );
}

function ProviderCard({ provider }: { provider: OperatorMailProvider }) {
  const { t } = useTranslation();
  const isSES = provider.provider === 'ses';
  const titleId = `mail-provider-${provider.provider}-title`;

  return (
    <SectionCard
      icon={isSES ? Server : Cloud}
      titleId={titleId}
      title={t(`mailProviders.providers.${provider.provider}`)}
      description={t(`mailProviders.providerDescriptions.${provider.provider}`)}
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          {provider.default ? (
            <StatusBadge tone="brand">{t('mailProviders.default')}</StatusBadge>
          ) : null}
          <StatusBadge tone={provider.configured ? 'success' : 'neutral'}>
            {provider.configured ? t('mailProviders.configured') : t('mailProviders.notConfigured')}
          </StatusBadge>
        </div>
      }
      contentClassName="p-0"
    >
      {isSES && provider.configured ? (
        <dl className="divide-y divide-border text-sm">
          <div className="definition-row">
            <dt>{t('mailProviders.ses.region')}</dt>
            <dd>
              <code>{provider.region || '—'}</code>
            </dd>
          </div>
          <div className="definition-row">
            <dt>{t('mailProviders.ses.endpointHost')}</dt>
            <dd title={provider.endpoint_host || undefined}>
              <code>{provider.endpoint_host || '—'}</code>
            </dd>
          </div>
          <div className="definition-row">
            <dt>{t('mailProviders.ses.configurationSet')}</dt>
            <dd>
              <code>{provider.configuration_set || t('mailProviders.ses.none')}</code>
            </dd>
          </div>
          <div className="definition-row">
            <dt>{t('mailProviders.ses.snsEvents')}</dt>
            <dd>
              <StatusBadge tone={provider.sns_events_configured ? 'success' : 'warning'}>
                {provider.sns_events_configured
                  ? t('mailProviders.ses.snsOn')
                  : t('mailProviders.ses.snsOff')}
              </StatusBadge>
            </dd>
          </div>
        </dl>
      ) : provider.configured ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          {t('mailProviders.cloudflareReady')}
        </p>
      ) : (
        <div className="px-5 py-4 text-sm">
          <p className="text-muted-foreground">{t('mailProviders.setupHint')}</p>
          <ul className="mt-2 grid gap-1">
            {providerVariables[provider.provider].map((name) => (
              <li key={name}>
                <code className="text-xs">{name}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {isSES && provider.configured ? <SESAccountPanel /> : null}
      {isSES && provider.configured ? <SESEventsPanel provider={provider} /> : null}
    </SectionCard>
  );
}

function TestSendCard({ data }: { data: OperatorMailProviders }) {
  const { t } = useTranslation();
  const testSend = useMailProviderTestSend();
  const configured = data.providers.filter((provider) => provider.configured);
  const initialProvider =
    configured.find((provider) => provider.default)?.provider ?? configured[0]?.provider;
  const [provider, setProvider] = useState<TestableMailProvider | undefined>(initialProvider);
  const [to, setTo] = useState('');
  const [from, setFrom] = useState('');
  const [touched, setTouched] = useState(false);
  const providerId = useId();
  const toId = useId();
  const toHintId = useId();
  const fromId = useId();
  const fromHintId = useId();
  const defaultFrom = `noreply@${data.sending_domain}`;
  const toInvalid = !emailPattern.test(to.trim());
  const fromInvalid = from.trim() !== '' && !emailPattern.test(from.trim());

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    if (!provider || toInvalid || fromInvalid) {
      return;
    }
    testSend.mutate({ provider, to, from });
  };

  return (
    <SectionCard
      icon={Send}
      titleId="mail-provider-test-title"
      title={t('mailProviders.test.title')}
      description={t('mailProviders.test.description')}
    >
      {configured.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('mailProviders.test.noneConfigured')}
        </p>
      ) : (
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-3" noValidate>
          <div className="grid gap-1.5">
            <Label htmlFor={providerId}>{t('mailProviders.test.provider')}</Label>
            <Select
              name="provider"
              value={provider ?? ''}
              onValueChange={(value) => {
                setProvider(value as TestableMailProvider);
                testSend.reset();
              }}
            >
              <SelectTrigger id={providerId} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {configured.map((item) => (
                  <SelectItem key={item.provider} value={item.provider}>
                    {t(`mailProviders.providers.${item.provider}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={toId}>{t('mailProviders.test.to')}</Label>
            <Input
              id={toId}
              name="to"
              type="email"
              autoComplete="off"
              value={to}
              placeholder="ops@example.com"
              aria-describedby={toHintId}
              aria-invalid={touched && toInvalid ? true : undefined}
              onChange={(event) => setTo(event.target.value)}
            />
            <p
              id={toHintId}
              className={cn(
                'text-xs',
                touched && toInvalid ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              {touched && toInvalid
                ? t('mailProviders.test.toInvalid')
                : t('mailProviders.test.toHint')}
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={fromId}>{t('mailProviders.test.from')}</Label>
            <Input
              id={fromId}
              name="from"
              type="email"
              autoComplete="off"
              value={from}
              placeholder={defaultFrom}
              aria-describedby={fromHintId}
              aria-invalid={touched && fromInvalid ? true : undefined}
              onChange={(event) => setFrom(event.target.value)}
            />
            <p
              id={fromHintId}
              className={cn(
                'text-xs',
                touched && fromInvalid ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              {touched && fromInvalid
                ? t('mailProviders.test.fromInvalid')
                : t('mailProviders.test.fromHint', { from: defaultFrom })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 md:col-span-3">
            <Button type="submit" disabled={testSend.isPending}>
              <Send aria-hidden="true" />
              {testSend.isPending ? t('mailProviders.test.sending') : t('mailProviders.test.send')}
            </Button>
            {testSend.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {t(testSendErrorKey(testSend.error))}
              </p>
            ) : null}
          </div>
        </form>
      )}
      {testSend.data ? <TestSendResult result={testSend.data} /> : null}
      {provider === 'ses' ? (
        <SESIdentityCheck address={from.trim() || defaultFrom} invalid={fromInvalid} />
      ) : null}
    </SectionCard>
  );
}

function TestSendResult({ result }: { result: OperatorMailProviderTestSend }) {
  const { t } = useTranslation();
  const providerName = t(`mailProviders.providers.${result.provider}`);

  if (result.outcome === 'accepted') {
    return (
      <div
        role="status"
        className="mt-4 flex items-start gap-3 rounded-lg border border-success/30 bg-success-subtle px-4 py-3.5 text-sm text-success-strong"
      >
        <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <p className="font-medium">
            {t('mailProviders.result.acceptedTitle', { provider: providerName, to: result.to })}
          </p>
          <p className="mt-0.5 text-xs opacity-90">
            {t('mailProviders.result.from', { from: result.from })}
          </p>
          {result.message_id ? (
            <p className="mt-1 break-all font-mono text-xs">
              {t('mailProviders.result.messageId', { messageId: result.message_id })}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  const rejected = result.outcome === 'rejected';
  return (
    <div
      role="alert"
      className={cn(
        'mt-4 flex items-start gap-3 rounded-lg border px-4 py-3.5 text-sm',
        rejected
          ? 'border-danger/30 bg-danger-subtle text-danger-strong'
          : 'border-warning/30 bg-warning-subtle text-warning-strong',
      )}
    >
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        <p className="font-medium">
          {rejected
            ? t('mailProviders.result.rejectedTitle', { provider: providerName })
            : t('mailProviders.result.unavailableTitle', { provider: providerName })}
        </p>
        <p className="mt-0.5 text-xs opacity-90">
          {rejected
            ? t(rejectionHintKey(result.provider_code))
            : t('mailProviders.result.unavailableDescription')}
        </p>
        {result.provider_code ? (
          <p className="mt-1 font-mono text-xs">
            {result.provider_status
              ? t('mailProviders.result.codeWithStatus', {
                  code: result.provider_code,
                  status: result.provider_status,
                })
              : t('mailProviders.result.code', { code: result.provider_code })}
          </p>
        ) : null}
      </div>
    </div>
  );
}

const sesIdentityCodes = new Set([
  'ses.message_rejected',
  'ses.mail_from_domain_not_verified_exception',
  'ses.not_found_exception',
]);
const sesPausedCodes = new Set(['ses.account_suspended_exception', 'ses.sending_paused_exception']);
const sesCredentialCodes = new Set([
  'ses.unrecognized_client_exception',
  'ses.invalid_signature_exception',
  'ses.signature_does_not_match',
  'ses.access_denied_exception',
  'ses.expired_token_exception',
  'ses.invalid_client_token_id',
]);

/** A hint for the provider rejections operators meet most while setting a provider up. */
function rejectionHintKey(code: string): string {
  if (sesIdentityCodes.has(code)) {
    return 'mailProviders.result.hints.sesIdentity';
  }
  if (sesPausedCodes.has(code)) {
    return 'mailProviders.result.hints.sesPaused';
  }
  if (
    sesCredentialCodes.has(code) ||
    code === 'provider.http_401' ||
    code === 'provider.http_403'
  ) {
    return 'mailProviders.result.hints.credentials';
  }
  return 'mailProviders.result.hints.generic';
}
