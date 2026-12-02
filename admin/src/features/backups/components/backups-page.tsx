import {
  Archive,
  DatabaseBackup,
  HardDrive,
  Info,
  RotateCw,
  ShieldCheck,
  ShieldOff,
  TriangleAlert,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SectionCard } from '@/components/layout/section-card';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/ui/status-badge';
import {
  isBackupCapabilityError,
  useOperatorBackupsStatus,
} from '@/features/backups/hooks/use-backups';
import type {
  OperatorBackupHealthStatus,
  OperatorBackupRun,
  OperatorBackupRunStatus,
  OperatorBackupsStatus,
} from '@/features/backups/types';
import {
  formatBytes,
  formatDuration,
  formatUtcTimestamp,
} from '@/features/backups/utils/format-backups';
import { ApiError } from '@/http/client';
import { cn } from '@/lib/cn';

const healthTone: Record<OperatorBackupHealthStatus, 'success' | 'warning' | 'danger' | 'neutral'> =
  {
    healthy: 'success',
    degraded: 'warning',
    failing: 'danger',
    never_run: 'neutral',
    disabled: 'neutral',
  };

const runStatusTone: Record<OperatorBackupRunStatus, 'success' | 'danger'> = {
  succeeded: 'success',
  failed: 'danger',
};

export function BackupsPage() {
  const { t } = useTranslation();
  const backups = useOperatorBackupsStatus();
  const data = backups.data;

  return (
    <div className="page-stack">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <header className="page-header">
          <p className="page-eyebrow">{t('backups.eyebrow')}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="!mt-0">{t('backups.title')}</h1>
            {data ? (
              <StatusBadge tone={healthTone[data.status]}>
                {t(`backups.status.${data.status}`)}
              </StatusBadge>
            ) : null}
          </div>
          <p>{t('backups.description')}</p>
        </header>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={backups.isFetching}
            onClick={() => void backups.refetch()}
          >
            <RotateCw aria-hidden="true" className={cn(backups.isFetching && 'animate-spin')} />
            {t('backups.refresh')}
          </Button>
        </div>
      </div>

      {backups.isPending ? (
        <BackupsSkeleton />
      ) : backups.isError ? (
        <BackupsError
          error={backups.error}
          retrying={backups.isFetching}
          onRetry={() => void backups.refetch()}
        />
      ) : (
        <BackupsContent data={backups.data} />
      )}
    </div>
  );
}

function BackupsSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, index) => (
          <Skeleton key={index} className="h-44 w-full rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-56 w-full rounded-lg" />
    </div>
  );
}

function BackupsError({
  error,
  retrying,
  onRetry,
}: {
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  if (isBackupCapabilityError(error)) {
    return (
      <Card className="rounded-lg py-0 shadow-xs">
        <div role="alert" className="flex items-start gap-3 p-5 text-sm">
          <ShieldOff aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div>
            <p className="font-medium">{t('backups.forbidden.title')}</p>
            <p className="mt-0.5 text-muted-foreground">{t('backups.forbidden.description')}</p>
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
          <p className="text-destructive">{t('backups.errors.unavailable')}</p>
          {requestId ? (
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              {t('backups.errors.requestId', { requestId })}
            </p>
          ) : null}
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          <RotateCw aria-hidden="true" />
          {t('backups.errors.retry')}
        </Button>
      </div>
    </Card>
  );
}

function BackupsContent({ data }: { data: OperatorBackupsStatus }) {
  const { t, i18n } = useTranslation();

  const columns: DataTableColumn<OperatorBackupRun>[] = [
    {
      id: 'backupId',
      header: t('backups.runs.columns.backupId'),
      className: 'whitespace-nowrap font-mono text-xs',
      cell: (run) => <code>{run.backup_id}</code>,
    },
    {
      id: 'status',
      header: t('backups.runs.columns.status'),
      className: 'whitespace-nowrap',
      cell: (run) => (
        <StatusBadge tone={runStatusTone[run.status]}>
          {t(`backups.runs.status.${run.status}`)}
        </StatusBadge>
      ),
    },
    {
      id: 'trigger',
      header: t('backups.runs.columns.trigger'),
      className: 'whitespace-nowrap',
      cell: (run) => t(`backups.runs.trigger.${run.trigger}`),
    },
    {
      id: 'totalSize',
      header: t('backups.runs.columns.totalSize'),
      align: 'end',
      className: 'whitespace-nowrap tabular-nums',
      cell: (run) => formatBytes(run.size_bytes),
    },
    {
      id: 'databaseSize',
      header: t('backups.runs.columns.databaseSize'),
      align: 'end',
      className: 'whitespace-nowrap tabular-nums',
      cell: (run) => formatBytes(run.database_bytes),
    },
    {
      id: 'attachments',
      header: t('backups.runs.columns.attachments'),
      align: 'end',
      className: 'whitespace-nowrap tabular-nums',
      cell: (run) =>
        t('backups.runs.attachmentsValue', {
          count: run.attachment_count,
          size: formatBytes(run.attachments_bytes),
        }),
    },
    {
      id: 'pruned',
      header: t('backups.runs.columns.pruned'),
      align: 'end',
      className: 'whitespace-nowrap tabular-nums',
      cell: (run) => run.pruned_count,
    },
    {
      id: 'duration',
      header: t('backups.runs.columns.duration'),
      align: 'end',
      className: 'whitespace-nowrap tabular-nums',
      cell: (run) => formatDuration(run.duration_ms),
    },
    {
      id: 'completedAt',
      header: t('backups.runs.columns.completedAt'),
      className: 'whitespace-nowrap tabular-nums text-muted-foreground',
      cell: (run) => (
        <time dateTime={run.completed_at}>
          {formatUtcTimestamp(run.completed_at, i18n.language)}
        </time>
      ),
    },
    {
      id: 'errorSummary',
      header: t('backups.runs.columns.errorSummary'),
      className: 'max-w-xs break-words',
      cell: (run) =>
        run.error_summary ? (
          <span className="text-xs text-danger-strong">{run.error_summary}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
  ];

  return (
    <>
      {!data.enabled ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-border bg-muted/50 px-4 py-3.5 text-sm"
        >
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="font-medium text-foreground">{t('backups.banners.disabledTitle')}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t('backups.banners.disabledDescription')}
            </p>
          </div>
        </div>
      ) : null}

      {data.status === 'failing' || data.status === 'degraded' ? (
        <div
          role="alert"
          className={cn(
            'flex items-start gap-3 rounded-lg border px-4 py-3.5 text-sm',
            data.status === 'failing'
              ? 'border-danger/30 bg-danger-subtle text-danger-strong'
              : 'border-warning/30 bg-warning-subtle text-warning-strong',
          )}
        >
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0">
            <p className="font-medium">
              {data.status === 'failing'
                ? t('backups.banners.failingTitle')
                : t('backups.banners.degradedTitle')}
            </p>
            <p className="mt-0.5 text-xs opacity-90">
              {data.status === 'failing'
                ? t('backups.banners.failingDescription')
                : t('backups.banners.degradedDescription')}
            </p>
            {data.latest_run?.error_summary ? (
              <p className="mt-1.5 font-mono text-xs">
                {t('backups.banners.latestError', { error: data.latest_run.error_summary })}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard
          icon={ShieldCheck}
          titleId="backups-health-title"
          title={t('backups.health.title')}
          description={t('backups.health.description')}
          contentClassName="p-0"
        >
          <dl className="divide-y divide-border text-sm">
            <div className="definition-row">
              <dt>{t('backups.health.status')}</dt>
              <dd>
                <StatusBadge tone={healthTone[data.status]}>
                  {t(`backups.status.${data.status}`)}
                </StatusBadge>
              </dd>
            </div>
            <div className="definition-row">
              <dt>{t('backups.health.lastSuccessful')}</dt>
              <dd>
                {data.latest_successful_at ? (
                  <time dateTime={data.latest_successful_at}>
                    {formatUtcTimestamp(data.latest_successful_at, i18n.language)}
                  </time>
                ) : (
                  t('backups.never')
                )}
              </dd>
            </div>
            <div className="definition-row">
              <dt>{t('backups.health.scheduleInterval')}</dt>
              <dd>
                <code>{data.schedule_interval || t('backups.notConfigured')}</code>
              </dd>
            </div>
          </dl>
        </SectionCard>

        <SectionCard
          icon={HardDrive}
          titleId="backups-storage-title"
          title={t('backups.storage.title')}
          description={t('backups.storage.description')}
          contentClassName="p-0"
        >
          <dl className="divide-y divide-border text-sm">
            <div className="definition-row">
              <dt>{t('backups.storage.endpointHost')}</dt>
              <dd title={data.storage.endpoint_host || undefined}>
                <code>{data.storage.endpoint_host || t('backups.notConfigured')}</code>
              </dd>
            </div>
            <div className="definition-row">
              <dt>{t('backups.storage.bucket')}</dt>
              <dd title={data.storage.bucket || undefined}>
                <code>{data.storage.bucket || t('backups.notConfigured')}</code>
              </dd>
            </div>
            <div className="definition-row">
              <dt>{t('backups.storage.region')}</dt>
              <dd>
                <code>{data.storage.region || t('backups.notConfigured')}</code>
              </dd>
            </div>
            <div className="definition-row">
              <dt>{t('backups.storage.prefix')}</dt>
              <dd title={data.storage.prefix || undefined}>
                <code>{data.storage.prefix || '—'}</code>
              </dd>
            </div>
            <div className="definition-row">
              <dt>{t('backups.storage.encryption')}</dt>
              <dd>
                <StatusBadge tone={data.encryption ? 'brand' : 'neutral'}>
                  {data.encryption || t('backups.notConfigured')}
                </StatusBadge>
              </dd>
            </div>
          </dl>
        </SectionCard>

        <SectionCard
          icon={Archive}
          titleId="backups-retention-title"
          title={t('backups.retention.title')}
          description={t('backups.retention.description')}
          contentClassName="p-0"
        >
          <dl className="divide-y divide-border text-sm">
            <div className="definition-row">
              <dt>{t('backups.retention.daily')}</dt>
              <dd>{t('backups.retention.dailyValue', { count: data.retention.daily })}</dd>
            </div>
            <div className="definition-row">
              <dt>{t('backups.retention.weekly')}</dt>
              <dd>{t('backups.retention.weeklyValue', { count: data.retention.weekly })}</dd>
            </div>
          </dl>
        </SectionCard>
      </div>

      <SectionCard
        icon={DatabaseBackup}
        titleId="backups-runs-title"
        title={t('backups.runs.title')}
        description={t('backups.runs.description')}
        contentClassName="p-0"
      >
        <DataTable
          columns={columns}
          rows={data.recent_runs}
          rowKey={(run) => run.id}
          status="success"
          errorMessage={t('backups.errors.unavailable')}
          emptyMessage={t('backups.runs.empty')}
          minWidthClassName="min-w-[960px]"
          alignTop
        />
      </SectionCard>
    </>
  );
}
