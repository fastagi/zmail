import { RotateCw, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/status-badge';
import { useSESAccount } from '@/features/mail-providers/hooks/use-ses-account';
import type { OperatorSESAccount } from '@/features/mail-providers/services/ses-account-service';
import { cn } from '@/lib/cn';

type EnforcementTone = 'success' | 'warning' | 'danger' | 'neutral';

function enforcementTone(status: string): EnforcementTone {
  switch (status) {
    case 'HEALTHY':
      return 'success';
    case 'PROBATION':
      return 'warning';
    case 'SHUTDOWN':
      return 'danger';
    default:
      return 'neutral';
  }
}

/**
 * The Amazon SES account status (sandbox or production access, paused sending, enforcement, and
 * the 24-hour quota) for the instance's SES credentials. Render it only when SES is configured:
 * each read calls SES GetAccount.
 */
export function SESAccountPanel() {
  const { t, i18n } = useTranslation();
  const query = useSESAccount();
  const titleId = 'ses-account-title';

  return (
    <section aria-labelledby={titleId} className="border-t border-border px-5 py-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} className="font-medium">
          {t('mailProviders.sesAccount.title')}
        </h3>
        <div className="flex items-center gap-2">
          {query.data ? (
            <span className="text-xs text-muted-foreground">
              {t('mailProviders.sesAccount.checkedAt', {
                time: formatTime(query.data.checked_at, i18n.language),
              })}
            </span>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RotateCw
              aria-hidden="true"
              className={cn('size-3.5', query.isFetching && 'animate-spin')}
            />
            {t('mailProviders.sesAccount.refresh')}
          </Button>
        </div>
      </div>
      {query.isPending ? (
        <div className="mt-3 grid gap-2" aria-label={t('mailProviders.sesAccount.loading')}>
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      ) : query.isError ? (
        <p className="mt-3 text-danger-strong">{t('mailProviders.sesAccount.errorTitle')}</p>
      ) : (
        <SESAccountResult result={query.data} />
      )}
    </section>
  );
}

function SESAccountResult({ result }: { result: OperatorSESAccount }) {
  const { t, i18n } = useTranslation();
  const account = result.account;

  if (result.outcome !== 'ok' || !account) {
    const rejected = result.outcome === 'rejected';
    return (
      <Notice tone={rejected ? 'danger' : 'warning'}>
        <p className="font-medium">
          {rejected
            ? t('mailProviders.sesAccount.rejectedTitle')
            : t('mailProviders.sesAccount.unavailableTitle')}
        </p>
        <p className="mt-0.5 text-xs opacity-90">
          {rejected
            ? t('mailProviders.sesAccount.rejectedHint')
            : t('mailProviders.sesAccount.unavailableHint')}
        </p>
        {result.provider_code ? (
          <p className="mt-1 font-mono text-xs">
            {result.provider_status
              ? t('mailProviders.sesAccount.codeWithStatus', {
                  code: result.provider_code,
                  status: result.provider_status,
                })
              : t('mailProviders.sesAccount.code', { code: result.provider_code })}
          </p>
        ) : null}
      </Notice>
    );
  }

  const numbers = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const quota = account.send_quota;
  const unlimited = quota.max_24_hour_send < 0;
  const usage =
    !unlimited && quota.max_24_hour_send > 0
      ? Math.min(100, (quota.sent_last_24_hours / quota.max_24_hour_send) * 100)
      : 0;
  const enforcement = account.enforcement_status;

  return (
    <div className="mt-3 grid gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusBadge tone={account.production_access_enabled ? 'success' : 'warning'}>
          {account.production_access_enabled
            ? t('mailProviders.sesAccount.production')
            : t('mailProviders.sesAccount.sandbox')}
        </StatusBadge>
        <StatusBadge tone={account.sending_enabled ? 'success' : 'danger'}>
          {account.sending_enabled
            ? t('mailProviders.sesAccount.sendingEnabled')
            : t('mailProviders.sesAccount.sendingPaused')}
        </StatusBadge>
        <StatusBadge tone={enforcementTone(enforcement)}>
          {t('mailProviders.sesAccount.enforcement')}:{' '}
          {enforcement || t('mailProviders.sesAccount.enforcementUnknown')}
        </StatusBadge>
      </div>

      {!account.sending_enabled ? (
        <Notice tone="danger">
          <p className="font-medium">{t('mailProviders.sesAccount.sendingPausedTitle')}</p>
          <p className="mt-0.5 text-xs opacity-90">
            {t('mailProviders.sesAccount.sendingPausedHint')}
          </p>
        </Notice>
      ) : null}
      {!account.production_access_enabled ? (
        <Notice tone="warning">
          <p className="font-medium">{t('mailProviders.sesAccount.sandboxTitle')}</p>
          <p className="mt-0.5 text-xs opacity-90">{t('mailProviders.sesAccount.sandboxHint')}</p>
        </Notice>
      ) : null}

      <dl className="grid gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">{t('mailProviders.sesAccount.sent24h')}</dt>
          <dd className="mt-0.5 tabular-nums">
            {unlimited
              ? t('mailProviders.sesAccount.quotaUnlimited', {
                  sent: numbers.format(quota.sent_last_24_hours),
                })
              : t('mailProviders.sesAccount.quotaUsage', {
                  sent: numbers.format(quota.sent_last_24_hours),
                  max: numbers.format(quota.max_24_hour_send),
                })}
          </dd>
          {!unlimited ? (
            <div
              role="progressbar"
              aria-label={t('mailProviders.sesAccount.sent24h')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(usage)}
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn('h-full rounded-full', usage >= 90 ? 'bg-danger' : 'bg-brand')}
                style={{ width: `${usage}%` }}
              />
            </div>
          ) : null}
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">
            {t('mailProviders.sesAccount.sendRate')}
          </dt>
          <dd className="mt-0.5 tabular-nums">
            {t('mailProviders.sesAccount.sendRateValue', {
              rate: numbers.format(quota.max_send_rate),
            })}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function Notice({ tone, children }: { tone: 'danger' | 'warning'; children: ReactNode }) {
  return (
    <div
      className={cn(
        'flex items-start gap-3 rounded-lg border px-4 py-3 text-sm',
        tone === 'danger'
          ? 'border-danger/30 bg-danger-subtle text-danger-strong'
          : 'border-warning/30 bg-warning-subtle text-warning-strong',
      )}
    >
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function formatTime(value: string, language: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(parsed);
}
