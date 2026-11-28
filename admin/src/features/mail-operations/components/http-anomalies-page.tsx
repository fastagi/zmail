import {
  Activity,
  AlertTriangle,
  Clock,
  Copy,
  Eye,
  Gauge,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { SectionCard } from '@/components/layout/section-card';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { Input } from '@/components/ui/input';
import { PagePagination } from '@/components/ui/pagination';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { StatusBadge } from '@/components/ui/status-badge';
import {
  formatHttpStatus,
  formatRelativeTime,
  methodBadgeClass,
} from '@/features/audit/utils/format-audit';
import { LoadFailure } from '@/features/mail-operations/components/load-failure';
import { useHttpAnomalies } from '@/features/mail-operations/hooks/use-observability';
import {
  httpAnomalyStatusGroups,
  matchesAnomalyFilter,
  SLOW_REQUEST_THRESHOLD_MS,
  type HttpAnomaly,
  type HttpAnomalySearch,
  type HttpAnomalyStatusGroup,
  type SystemHealthStatus,
} from '@/features/mail-operations/observability-types';
import { copyText } from '@/lib/clipboard';
import { cn } from '@/lib/cn';

interface HttpAnomaliesPageProps {
  search: HttpAnomalySearch;
  onSearchChange: (search: HttpAnomalySearch) => void;
}

interface StatusGroupOverride {
  base: HttpAnomalyStatusGroup | undefined;
  value: HttpAnomalyStatusGroup;
}

interface QueryOverride {
  base: string | undefined;
  value: string | undefined;
}

function healthTone(status: SystemHealthStatus): 'success' | 'warning' | 'danger' {
  if (status === 'critical') return 'danger';
  if (status === 'degraded') return 'warning';
  return 'success';
}

export function HttpAnomaliesPage({ search, onSearchChange }: HttpAnomaliesPageProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;

  const [groupOverride, setGroupOverride] = useState<StatusGroupOverride | null>(null);
  const [queryOverride, setQueryOverride] = useState<QueryOverride | null>(null);
  const [queryInput, setQueryInput] = useState(search.q ?? '');
  const [selected, setSelected] = useState<HttpAnomaly | null>(null);

  const activeGroup: HttpAnomalyStatusGroup =
    groupOverride && groupOverride.base === search.status_group
      ? groupOverride.value
      : (search.status_group ?? 'all');

  const activeQuery =
    queryOverride && queryOverride.base === search.q ? queryOverride.value : search.q;

  const effectiveSearch: HttpAnomalySearch = useMemo(
    () => ({
      ...search,
      status_group: activeGroup,
      q: activeQuery,
    }),
    [activeGroup, activeQuery, search],
  );

  const anomalies = useHttpAnomalies(effectiveSearch);

  const dateFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'medium',
      }),
    [locale],
  );

  const rows = useMemo(() => {
    const items = anomalies.data?.items ?? [];
    return items.filter((item) => matchesAnomalyFilter(item, activeGroup, activeQuery));
  }, [activeGroup, activeQuery, anomalies.data?.items]);

  const summary = anomalies.data?.summary;
  const fallbackMode = anomalies.data?.fallbackMode ?? 'live';

  const selectStatusGroup = (next: HttpAnomalyStatusGroup) => {
    setGroupOverride({ base: search.status_group, value: next });
    onSearchChange({
      ...search,
      status_group: next === 'all' ? undefined : next,
      page: undefined,
    });
  };

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = queryInput.trim() || undefined;
    setQueryOverride({ base: search.q, value: trimmed });
    onSearchChange({
      ...search,
      status_group: activeGroup === 'all' ? undefined : activeGroup,
      q: trimmed,
      page: undefined,
    });
  };

  const clearSearch = () => {
    setQueryInput('');
    setQueryOverride({ base: search.q, value: undefined });
    onSearchChange({
      ...search,
      status_group: activeGroup === 'all' ? undefined : activeGroup,
      q: undefined,
      page: undefined,
    });
  };

  const handleCopyRequestId = async (requestId: string) => {
    if (!requestId) return;
    if (await copyText(requestId)) {
      toast.success(t('observability.anomalies.copiedRequestId', { id: requestId }));
    } else {
      toast.error(t('audit.copyFailed'));
    }
  };

  const handleCopyDiagnostics = async (item: HttpAnomaly) => {
    const lines = [
      `Status: ${item.status_code}`,
      `Request: ${item.method} ${item.path}`,
      `Error Code: ${item.error_code || '-'}`,
      `Latency: ${item.latency_ms !== null ? `${Math.round(item.latency_ms)} ms` : '-'}`,
      `Request ID: ${item.request_id || '-'}`,
      `Time: ${item.created_at}`,
    ];
    if (await copyText(lines.join('\n'))) {
      toast.success(t('observability.anomalies.copiedDiagnostics'));
    } else {
      toast.error(t('audit.copyFailed'));
    }
  };

  const kpiCards = [
    {
      id: '5xx',
      icon: AlertTriangle,
      label: t('observability.anomalies.kpi.serverErrors'),
      value: summary ? String(summary.server_errors_24h) : '—',
      valueClassName:
        summary && summary.server_errors_24h > 0 ? 'text-danger-strong' : 'text-foreground',
    },
    {
      id: '429',
      icon: ShieldAlert,
      label: t('observability.anomalies.kpi.rateLimited'),
      value: summary ? String(summary.rate_limited_24h) : '—',
      valueClassName:
        summary && summary.rate_limited_24h > 0 ? 'text-warning-strong' : 'text-foreground',
    },
    {
      id: 'slow',
      icon: Clock,
      label: t('observability.anomalies.kpi.slowRequests'),
      value: summary ? String(summary.slow_requests_24h) : '—',
      valueClassName:
        summary && summary.slow_requests_24h > 0 ? 'text-warning-strong' : 'text-foreground',
    },
  ] as const;

  const columns: DataTableColumn<HttpAnomaly>[] = [
    {
      id: 'status',
      header: t('observability.anomalies.columns.status'),
      className: 'whitespace-nowrap',
      cell: (item) => {
        const status = formatHttpStatus(item.status_code, locale);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    {
      id: 'request',
      header: t('observability.anomalies.columns.request'),
      cell: (item) => (
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              'inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none tracking-wide',
              methodBadgeClass(item.method),
            )}
          >
            {item.method}
          </span>
          <code className="block max-w-[260px] truncate text-xs text-foreground" title={item.path}>
            {item.path}
          </code>
        </div>
      ),
    },
    {
      id: 'errorCode',
      header: t('observability.anomalies.columns.errorCode'),
      className: 'whitespace-nowrap',
      cell: (item) =>
        item.error_code ? (
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">
            {item.error_code}
          </code>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      id: 'latency',
      header: t('observability.anomalies.columns.latency'),
      className: 'whitespace-nowrap tabular-nums',
      cell: (item) =>
        item.latency_ms !== null ? (
          <span
            className={cn(
              'text-xs font-medium',
              item.latency_ms >= SLOW_REQUEST_THRESHOLD_MS
                ? 'text-warning-strong'
                : 'text-foreground',
            )}
          >
            {t('observability.anomalies.latencyMs', { ms: Math.round(item.latency_ms) })}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      id: 'requestId',
      header: t('observability.anomalies.columns.requestId'),
      className: 'whitespace-nowrap',
      cell: (item) =>
        item.request_id ? (
          <div className="inline-flex items-center gap-1">
            <code className="text-xs text-muted-foreground">{item.request_id}</code>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label={t('observability.anomalies.copyRequestIdLabel', { id: item.request_id })}
              title={t('observability.anomalies.copyRequestIdLabel', { id: item.request_id })}
              onClick={() => void handleCopyRequestId(item.request_id)}
            >
              <Copy aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      id: 'time',
      header: t('observability.anomalies.columns.time'),
      className: 'whitespace-nowrap',
      cell: (item) => {
        const parsed = new Date(item.created_at);
        const formatted = Number.isNaN(parsed.getTime())
          ? item.created_at
          : dateFormat.format(parsed);
        const relative = formatRelativeTime(item.created_at, locale);
        return (
          <div title={formatted}>
            <div className="text-xs font-medium text-foreground">{relative}</div>
            <div className="text-[11px] text-muted-foreground tabular-nums">{formatted}</div>
          </div>
        );
      },
    },
    {
      id: 'actions',
      header: t('observability.anomalies.columns.actions'),
      align: 'end',
      className: 'whitespace-nowrap',
      cell: (item) => (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setSelected(item)}
          aria-label={t('observability.anomalies.inspectLabel', {
            method: item.method,
            path: item.path,
          })}
        >
          <Eye aria-hidden="true" />
          {t('observability.anomalies.inspect')}
        </Button>
      ),
    },
  ];

  const rowClassName = (item: HttpAnomaly) =>
    item.status_code >= 500
      ? '[&>td:first-child]:shadow-[inset_3px_0_0_0_var(--danger)] bg-danger-subtle/30 hover:bg-danger-subtle/50'
      : item.status_code === 429 ||
          (item.latency_ms !== null && item.latency_ms >= SLOW_REQUEST_THRESHOLD_MS)
        ? '[&>td:first-child]:shadow-[inset_3px_0_0_0_var(--warning)] bg-warning-subtle/25 hover:bg-warning-subtle/45'
        : undefined;

  return (
    <div className="page-stack">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <header className="page-header">
          <p className="page-eyebrow">{t('observability.anomalies.eyebrow')}</p>
          <h1>{t('observability.anomalies.title')}</h1>
          <p>{t('observability.anomalies.description')}</p>
        </header>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={anomalies.isFetching}
          onClick={() => void anomalies.refetch()}
        >
          <RefreshCw aria-hidden="true" className={cn(anomalies.isFetching && 'animate-spin')} />
          {t('observability.anomalies.refresh')}
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <Card
              key={card.id}
              className="flex items-center gap-3 rounded-lg px-4 py-3.5 shadow-xs"
            >
              <span className="icon-surface" aria-hidden="true">
                <Icon className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-medium text-subtle">{card.label}</p>
                <p className={cn('mt-0.5 text-lg font-semibold tabular-nums', card.valueClassName)}>
                  {card.value}
                </p>
              </div>
            </Card>
          );
        })}

        <Card className="flex items-center gap-3 rounded-lg px-4 py-3.5 shadow-xs">
          <span className="icon-surface" aria-hidden="true">
            <Gauge className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-subtle">
              {t('observability.anomalies.kpi.systemHealth')}
            </p>
            <div className="mt-1">
              {summary ? (
                <StatusBadge tone={healthTone(summary.health_status)}>
                  {t(`observability.anomalies.health.${summary.health_status}`)}
                </StatusBadge>
              ) : (
                <span className="text-sm text-muted-foreground">—</span>
              )}
            </div>
          </div>
        </Card>
      </div>

      {anomalies.isError ? (
        <Card className="rounded-lg py-0 shadow-xs">
          <LoadFailure
            error={anomalies.error}
            onRetry={() => void anomalies.refetch()}
            retrying={anomalies.isFetching}
          />
        </Card>
      ) : (
        <SectionCard
          icon={Activity}
          titleId="http-anomalies-title"
          title={t('observability.anomalies.listTitle')}
          description={
            anomalies.data
              ? t('observability.anomalies.total', { count: anomalies.data.meta.total })
              : t('common.loading')
          }
          contentClassName="p-0"
          toolbar={
            <div className="space-y-3">
              {fallbackMode !== 'live' ? (
                <div
                  role="status"
                  className="rounded-md border border-brand/25 bg-brand-subtle px-3 py-2 text-xs text-brand-strong"
                >
                  {fallbackMode === 'audit_feed'
                    ? t('observability.anomalies.fallbackAuditFeed')
                    : t('observability.anomalies.fallbackAwaitingUpgrade')}
                </div>
              ) : null}

              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  role="group"
                  aria-label={t('observability.anomalies.filterGroupLabel')}
                >
                  {httpAnomalyStatusGroups.map((group) => {
                    const active = activeGroup === group;
                    return (
                      <button
                        key={group}
                        type="button"
                        aria-pressed={active}
                        onClick={() => selectStatusGroup(group)}
                        className={cn(
                          'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors',
                          active
                            ? group === '5xx'
                              ? 'border-danger/40 bg-danger-subtle text-danger-strong'
                              : group === '429' || group === 'slow'
                                ? 'border-warning/40 bg-warning-subtle text-warning-strong'
                                : 'border-brand/30 bg-brand-subtle text-brand-strong'
                            : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        {t(`observability.anomalies.filters.${group}`)}
                      </button>
                    );
                  })}
                </div>

                <form role="search" onSubmit={submitSearch} className="flex gap-2">
                  <Input
                    aria-label={t('observability.anomalies.searchLabel')}
                    placeholder={t('observability.anomalies.searchPlaceholder')}
                    maxLength={120}
                    value={queryInput}
                    onChange={(event) => setQueryInput(event.target.value)}
                    className="w-full sm:w-64"
                  />
                  {activeQuery ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={t('observability.anomalies.clearSearch')}
                      title={t('observability.anomalies.clearSearch')}
                      onClick={clearSearch}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  ) : null}
                  <Button
                    type="submit"
                    size="icon"
                    variant="outline"
                    aria-label={t('observability.anomalies.searchLabel')}
                  >
                    <Search aria-hidden="true" />
                  </Button>
                </form>
              </div>
            </div>
          }
        >
          <DataTable
            columns={columns}
            rows={anomalies.status === 'success' ? rows : undefined}
            rowKey={(item) => item.id}
            rowClassName={rowClassName}
            status={anomalies.status}
            errorMessage={t('observability.anomalies.errors.unavailable')}
            emptyMessage={t('observability.anomalies.empty')}
            minWidthClassName="min-w-[820px]"
          />

          <PagePagination
            meta={anomalies.data?.meta}
            label={t('observability.anomalies.pagination')}
            onPageChange={(next) =>
              onSearchChange({
                ...search,
                status_group: activeGroup === 'all' ? undefined : activeGroup,
                q: activeQuery,
                page: next,
              })
            }
          />
        </SectionCard>
      )}

      <Sheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <SheetContent side="right" className="overflow-y-auto sm:max-w-md">
          {selected ? (
            <div className="space-y-5">
              <SheetHeader>
                <SheetTitle>{t('observability.anomalies.sheet.title')}</SheetTitle>
                <SheetDescription>{t('observability.anomalies.sheet.description')}</SheetDescription>
              </SheetHeader>

              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <StatusBadge tone={formatHttpStatus(selected.status_code, locale).tone}>
                  {formatHttpStatus(selected.status_code, locale).label}
                </StatusBadge>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleCopyDiagnostics(selected)}
                >
                  <Copy aria-hidden="true" />
                  {t('observability.anomalies.sheet.copyDiagnostics')}
                </Button>
              </div>

              <dl className="grid gap-3 text-xs">
                <div>
                  <dt className="text-muted-foreground">
                    {t('observability.anomalies.columns.request')}
                  </dt>
                  <dd className="mt-1 break-all font-mono text-foreground">
                    {selected.method} {selected.path}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t('observability.anomalies.columns.errorCode')}
                  </dt>
                  <dd className="mt-1 font-mono text-foreground">{selected.error_code || '—'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t('observability.anomalies.columns.latency')}
                  </dt>
                  <dd className="mt-1 tabular-nums text-foreground">
                    {selected.latency_ms !== null
                      ? t('observability.anomalies.latencyMs', {
                          ms: Math.round(selected.latency_ms),
                        })
                      : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t('observability.anomalies.columns.requestId')}
                  </dt>
                  <dd className="mt-1 flex items-center gap-2">
                    <code className="break-all text-foreground">{selected.request_id || '—'}</code>
                    {selected.request_id ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7"
                        onClick={() => void handleCopyRequestId(selected.request_id)}
                      >
                        <Copy aria-hidden="true" />
                        {t('audit.copyRequestId')}
                      </Button>
                    ) : null}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    {t('observability.anomalies.columns.time')}
                  </dt>
                  <dd className="mt-1 tabular-nums text-foreground">{selected.created_at}</dd>
                </div>
                {selected.user_id !== null ? (
                  <div>
                    <dt className="text-muted-foreground">
                      {t('observability.anomalies.sheet.actor')}
                    </dt>
                    <dd className="mt-1 text-foreground">
                      {t('audit.actorUser', { id: selected.user_id })}
                    </dd>
                  </div>
                ) : null}
                {selected.detail ? (
                  <div>
                    <dt className="text-muted-foreground">
                      {t('observability.anomalies.sheet.detail')}
                    </dt>
                    <dd className="mt-1 break-words text-foreground">{selected.detail}</dd>
                  </div>
                ) : null}
              </dl>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
