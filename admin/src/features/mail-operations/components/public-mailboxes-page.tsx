import { Ban, CircleCheck, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { SectionCard } from '@/components/layout/section-card';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PagePagination } from '@/components/ui/pagination';
import { StatusBadge } from '@/components/ui/status-badge';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { LoadFailure } from '@/features/mail-operations/components/load-failure';
import {
  usePublicMailboxAction,
  usePublicMailboxes,
} from '@/features/mail-operations/hooks/use-observability';
import {
  publicMailboxStatusFilters,
  type PublicMailboxAction,
  type PublicMailboxItem,
  type PublicMailboxSearch,
  type PublicMailboxStatusFilter,
} from '@/features/mail-operations/observability-types';
import { ApiError } from '@/http/client';
import { ApiErrorCode } from '@/http/codes';
import { cn } from '@/lib/cn';

interface PublicMailboxesPageProps {
  search: PublicMailboxSearch;
  onSearchChange: (search: PublicMailboxSearch) => void;
}

interface PendingMailboxAction {
  action: PublicMailboxAction;
  mailbox: PublicMailboxItem;
}

interface StatusFilterOverride {
  base: PublicMailboxStatusFilter | undefined;
  value: PublicMailboxStatusFilter;
}

function actionErrorKey(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404 || error.errorCode === ApiErrorCode.COMMON_NOT_FOUND) {
      return 'observability.publicMailboxes.errors.notFound';
    }
    if (error.errorCode === ApiErrorCode.OPERATOR_CAPABILITY_REQUIRED) {
      return 'observability.publicMailboxes.errors.forbidden';
    }
  }
  return 'observability.publicMailboxes.errors.actionFailed';
}

export function PublicMailboxesPage({ search, onSearchChange }: PublicMailboxesPageProps) {
  const { t, i18n } = useTranslation();
  const [statusOverride, setStatusOverride] = useState<StatusFilterOverride | null>(null);
  const [queryInput, setQueryInput] = useState(search.q ?? '');
  const [pending, setPending] = useState<PendingMailboxAction | null>(null);
  const [reason, setReason] = useState('');

  const activeStatus: PublicMailboxStatusFilter =
    statusOverride && statusOverride.base === search.status
      ? statusOverride.value
      : (search.status ?? 'frozen');

  const effectiveSearch: PublicMailboxSearch = useMemo(
    () => ({
      ...search,
      status: activeStatus,
    }),
    [activeStatus, search],
  );

  const mailboxes = usePublicMailboxes(effectiveSearch);
  const mailboxAction = usePublicMailboxAction();

  const dateFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.language, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    [i18n.language],
  );

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearchChange({
      ...search,
      status: activeStatus,
      q: queryInput.trim() || undefined,
      page: undefined,
    });
  };

  const openConfirm = (action: PublicMailboxAction, mailbox: PublicMailboxItem) => {
    setReason('');
    mailboxAction.reset();
    setPending({ action, mailbox });
  };

  const confirmAction = () => {
    if (!pending) return;
    mailboxAction.mutate(
      {
        action: pending.action,
        mailboxId: pending.mailbox.id,
        reason: reason.trim() || undefined,
      },
      {
        onSuccess: () => {
          toast.success(
            t(`observability.publicMailboxes.done.${pending.action}`, {
              address: pending.mailbox.address,
            }),
          );
          setPending(null);
          setReason('');
        },
      },
    );
  };

  const columns: DataTableColumn<PublicMailboxItem>[] = [
    {
      id: 'mailbox',
      header: t('observability.publicMailboxes.columns.mailbox'),
      cell: (item) => (
        <div className="min-w-0">
          <div className="font-mono text-xs font-medium text-foreground">{item.address}</div>
          <div className="text-xs text-muted-foreground">
            {item.owner_label
              ? item.owner_label
              : item.user_id !== null
                ? t('audit.actorUser', { id: item.user_id })
                : `#${item.id}`}
          </div>
        </div>
      ),
    },
    {
      id: 'status',
      header: t('observability.publicMailboxes.columns.status'),
      className: 'whitespace-nowrap',
      cell: (item) => (
        <StatusBadge tone={item.status === 'frozen' ? 'danger' : 'success'}>
          {t(`observability.publicMailboxes.status.${item.status}`)}
        </StatusBadge>
      ),
    },
    {
      id: 'signals',
      header: t('observability.publicMailboxes.columns.signals'),
      className: 'whitespace-nowrap tabular-nums text-xs',
      cell: (item) => (
        <span>
          {t('observability.publicMailboxes.signalsSummary', {
            bounces: item.bounce_count,
            complaints: item.complaint_count,
            sent: item.daily_sent,
          })}
        </span>
      ),
    },
    {
      id: 'reason',
      header: t('observability.publicMailboxes.columns.reason'),
      cell: (item) =>
        item.freeze_reason ? (
          <span className="text-xs text-foreground">{item.freeze_reason}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      id: 'updated',
      header: t('observability.publicMailboxes.columns.updated'),
      className: 'whitespace-nowrap text-xs text-muted-foreground tabular-nums',
      cell: (item) => {
        if (!item.updated_at) return '—';
        const parsed = new Date(item.updated_at);
        return Number.isNaN(parsed.getTime()) ? item.updated_at : dateFormat.format(parsed);
      },
    },
    {
      id: 'actions',
      header: t('observability.publicMailboxes.columns.actions'),
      align: 'end',
      className: 'whitespace-nowrap',
      cell: (item) =>
        item.status === 'frozen' ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => openConfirm('unfreeze', item)}
          >
            <CircleCheck aria-hidden="true" />
            {t('observability.publicMailboxes.actions.unfreeze')}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => openConfirm('freeze', item)}
          >
            <Ban aria-hidden="true" />
            {t('observability.publicMailboxes.actions.freeze')}
          </Button>
        ),
    },
  ];

  return (
    <div className="page-stack">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <header className="page-header">
          <p className="page-eyebrow">{t('observability.publicMailboxes.eyebrow')}</p>
          <h1>{t('observability.publicMailboxes.title')}</h1>
          <p>{t('observability.publicMailboxes.description')}</p>
        </header>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={mailboxes.isFetching}
          onClick={() => void mailboxes.refetch()}
        >
          <RefreshCw aria-hidden="true" className={cn(mailboxes.isFetching && 'animate-spin')} />
          {t('observability.anomalies.refresh')}
        </Button>
      </div>

      {mailboxes.isError ? (
        <Card className="rounded-lg py-0 shadow-xs">
          <LoadFailure
            error={mailboxes.error}
            onRetry={() => void mailboxes.refetch()}
            retrying={mailboxes.isFetching}
          />
        </Card>
      ) : (
        <SectionCard
          icon={ShieldAlert}
          titleId="public-mailboxes-title"
          title={t('observability.publicMailboxes.listTitle')}
          description={
            mailboxes.data
              ? t('observability.publicMailboxes.total', { count: mailboxes.data.meta.total })
              : t('common.loading')
          }
          contentClassName="p-0"
          actions={
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <form role="search" onSubmit={submitSearch} className="flex gap-2">
                <Input
                  aria-label={t('observability.publicMailboxes.searchLabel')}
                  placeholder={t('observability.publicMailboxes.searchPlaceholder')}
                  maxLength={120}
                  value={queryInput}
                  onChange={(event) => setQueryInput(event.target.value)}
                  className="w-full sm:w-56"
                />
                <Button
                  type="submit"
                  size="icon"
                  variant="outline"
                  aria-label={t('observability.publicMailboxes.searchLabel')}
                >
                  <Search aria-hidden="true" />
                </Button>
              </form>
              <ToggleGroup
                type="single"
                className="segmented-control sm:w-auto"
                aria-label={t('observability.publicMailboxes.statusFilterLabel')}
                value={activeStatus}
                onValueChange={(value) => {
                  if (value) {
                    const next = value as PublicMailboxStatusFilter;
                    setStatusOverride({ base: search.status, value: next });
                    onSearchChange({
                      ...search,
                      status: next,
                      page: undefined,
                    });
                  }
                }}
              >
                {publicMailboxStatusFilters.map((value) => (
                  <ToggleGroupItem key={value} value={value}>
                    {t(`observability.publicMailboxes.filter.${value}`)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          }
          toolbar={
            mailboxes.data?.fallbackMode === 'awaiting_upgrade' ? (
              <div
                role="status"
                className="rounded-md border border-brand/25 bg-brand-subtle px-3 py-2 text-xs text-brand-strong"
              >
                {t('observability.publicMailboxes.fallbackAwaitingUpgrade')}
              </div>
            ) : undefined
          }
        >
          <DataTable
            columns={columns}
            rows={mailboxes.data?.items}
            rowKey={(item) => item.id}
            status={mailboxes.status}
            errorMessage={t('observability.publicMailboxes.errors.unavailable')}
            emptyMessage={t('observability.publicMailboxes.empty')}
            minWidthClassName="min-w-[760px]"
          />

          <PagePagination
            meta={mailboxes.data?.meta}
            label={t('observability.publicMailboxes.pagination')}
            onPageChange={(next) =>
              onSearchChange({
                ...search,
                status: activeStatus,
                page: next,
              })
            }
          />
        </SectionCard>
      )}

      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPending(null);
            setReason('');
            mailboxAction.reset();
          }
        }}
      >
        <DialogContent>
          {pending ? (
            <>
              <DialogTitle>
                {t(`observability.publicMailboxes.confirm.${pending.action}.title`, {
                  address: pending.mailbox.address,
                })}
              </DialogTitle>
              <DialogDescription>
                {t(`observability.publicMailboxes.confirm.${pending.action}.description`, {
                  address: pending.mailbox.address,
                })}
              </DialogDescription>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="public-mailbox-reason">
                  {t('observability.publicMailboxes.reasonLabel')}
                </Label>
                <Input
                  id="public-mailbox-reason"
                  maxLength={300}
                  placeholder={t('observability.publicMailboxes.reasonPlaceholder')}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </div>

              {mailboxAction.isError ? (
                <p role="alert" className="text-sm text-destructive">
                  {t(actionErrorKey(mailboxAction.error))}
                </p>
              ) : null}

              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="outline">
                    {t('common.cancel')}
                  </Button>
                </DialogClose>
                <Button
                  type="button"
                  variant={pending.action === 'unfreeze' ? 'default' : 'destructive'}
                  disabled={mailboxAction.isPending}
                  onClick={confirmAction}
                >
                  {t(`observability.publicMailboxes.actions.${pending.action}`)}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
