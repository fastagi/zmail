'use client';

import {
  AlertTriangle,
  Bot,
  CreditCard,
  Flame,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorAlert } from '@/features/mailbox/components/mail-shared';
import { useMailBriefing, useTestMailBotSettings } from '@/features/mailbox/hooks/use-ai-copilot';
import { useT } from '@/i18n';
import { cn } from '@/utils';

export interface BriefingMessageSelection {
  mailboxId: number;
  mailboxAddress: string;
  messageId: number;
  threadId: number;
  from: string;
  subject: string;
  snippet: string;
  receivedAt: string;
}

/**
 * Chief-of-Staff Daily Briefing dialog (`GET /api/mail-briefing`): executive headline, 4 KPI stat
 * cards, Action Required list, Bills & Alerts list, Shared Mailbox SLA Health (>4h overdue badge),
 * and one-click push to Feishu or open Feishu Bot Settings.
 */
export function InboxBriefingDialog({
  organizationId,
  open,
  onOpenChange,
  onSelectMessage,
  onSelectMailbox,
  onOpenBotSettings,
}: {
  organizationId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectMessage: (selection: BriefingMessageSelection) => void;
  onSelectMailbox: (mailboxId: number) => void;
  onOpenBotSettings: () => void;
}) {
  const t = useT('mailbox');
  const briefing = useMailBriefing(organizationId, 24, open);
  const pushFeishu = useTestMailBotSettings(organizationId);
  const data = briefing.data;

  const handlePushFeishu = () => {
    pushFeishu.mutate(
      { kind: 'briefing' },
      {
        onSuccess: () => toast.success(t('briefing.actions.pushedSuccess')),
        onError: () => toast.error(t('briefing.actions.pushedFailed')),
      }
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" closeLabel={t('actions.close')} data-briefing-dialog="">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <div className="flex items-center gap-2">
              <Sparkles className="size-5 text-brand" aria-hidden="true" />
              <DialogTitle>{t('briefing.title')}</DialogTitle>
              {data ? (
                <Badge variant={data.ai_powered ? 'default' : 'secondary'} className="text-[11px]">
                  {data.ai_powered ? t('briefing.aiBadge') : t('briefing.ruleBadge')}
                </Badge>
              ) : null}
            </div>
            <Button
              type="button"
              isIcon
              size="xs"
              variant="ghost"
              aria-label={t('briefing.refresh')}
              title={t('briefing.refresh')}
              disabled={briefing.isFetching}
              onClick={() => void briefing.refetch()}
            >
              <RefreshCw
                className={cn('size-3.5', briefing.isFetching && 'motion-safe:animate-spin')}
              />
            </Button>
          </div>
          <DialogDescription>
            {t('briefing.description', { hours: data?.window_hours ?? 24 })}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-5 py-1">
          {briefing.isPending ? (
            <div className="space-y-3" aria-label={t('briefing.loading')}>
              <Skeleton className="h-14 w-full" />
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
              <Skeleton className="h-32 w-full" />
            </div>
          ) : briefing.isError || !data ? (
            <ErrorAlert
              message={t('briefing.loadFailed')}
              retryLabel={t('actions.retry')}
              onRetry={() => void briefing.refetch()}
            />
          ) : (
            <>
              <div>
                <p className="text-base leading-relaxed text-text-main">
                  {data.headline}
                </p>
                {data.stats.noise_filtered_count > 0 ? (
                  <p className="mt-1 text-xs text-text-muted">
                    {t('briefing.noiseFiltered', { count: data.stats.noise_filtered_count })}
                  </p>
                ) : null}
              </div>

              <div className="grid grid-cols-2 border-t border-l border-border-main sm:grid-cols-4" data-briefing-kpis="">
                <KpiStat
                  label={t('briefing.kpi.unread')}
                  value={data.stats.unread_total}
                  tone="default"
                />
                <KpiStat
                  label={t('briefing.kpi.actionRequired')}
                  value={data.stats.action_required_count}
                  tone={data.stats.action_required_count > 0 ? 'error' : 'default'}
                />
                <KpiStat
                  label={t('briefing.kpi.billsAlerts')}
                  value={data.stats.bills_and_alerts_count}
                  tone="default"
                />
                <KpiStat
                  label={t('briefing.kpi.overdueShared')}
                  value={data.stats.overdue_shared_count}
                  tone={data.stats.overdue_shared_count > 0 ? 'warning' : 'default'}
                />
              </div>

              <section className="space-y-2" aria-label={t('briefing.sections.actionRequired')}>
                <h3 className="label-mono flex items-center gap-1.5 text-text-muted">
                  <Flame className="size-3.5" aria-hidden="true" />
                  {t('briefing.sections.actionRequired')}
                </h3>
                {data.action_required.length === 0 ? (
                  <p className="border-t border-border-main py-2.5 text-xs text-text-muted">
                    {t('briefing.sections.actionEmpty')}
                  </p>
                ) : (
                  <div className="divide-y divide-dashed divide-border-main border-y border-border-main">
                    {data.action_required.map(item => (
                      <button
                        key={`${item.mailbox_id}-${item.message_id}`}
                        type="button"
                        onClick={() => {
                          onSelectMessage({
                            mailboxId: item.mailbox_id,
                            mailboxAddress: item.mailbox_address,
                            messageId: item.message_id,
                            threadId: item.thread_id,
                            from: item.from,
                            subject: item.subject,
                            snippet: item.summary,
                            receivedAt: item.received_at,
                          });
                          onOpenChange(false);
                        }}
                        className="flex w-full flex-col gap-1 py-2.5 text-left focus-ring hover:bg-row-hover"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-text-main">
                            {item.subject}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {item.due_at ? (
                              <Badge variant="destructive" className="text-[10px]">
                                {t('briefing.item.dueBadge', { date: item.due_at.slice(0, 10) })}
                              </Badge>
                            ) : null}
                            <Badge variant="outline" className="text-[10px]">
                              {item.mailbox_address}
                            </Badge>
                          </div>
                        </div>
                        <p className="truncate text-xs text-text-muted">{item.from}</p>
                        <p className="line-clamp-2 text-xs text-text-subtle">{item.summary}</p>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-2" aria-label={t('briefing.sections.billsAlerts')}>
                <h3 className="label-mono flex items-center gap-1.5 text-text-muted">
                  <CreditCard className="size-3.5" aria-hidden="true" />
                  {t('briefing.sections.billsAlerts')}
                </h3>
                {data.bills_and_alerts.length === 0 ? (
                  <p className="border-t border-border-main py-2.5 text-xs text-text-muted">
                    {t('briefing.sections.billsEmpty')}
                  </p>
                ) : (
                  <div className="divide-y divide-dashed divide-border-main border-y border-border-main">
                    {data.bills_and_alerts.map(item => (
                      <button
                        key={`${item.mailbox_id}-${item.message_id}`}
                        type="button"
                        onClick={() => {
                          onSelectMessage({
                            mailboxId: item.mailbox_id,
                            mailboxAddress: item.mailbox_address,
                            messageId: item.message_id,
                            threadId: item.thread_id,
                            from: item.from,
                            subject: item.subject,
                            snippet: item.summary,
                            receivedAt: item.received_at,
                          });
                          onOpenChange(false);
                        }}
                        className="flex w-full flex-col gap-1 py-2.5 text-left focus-ring hover:bg-row-hover"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-text-main">
                            {item.subject}
                          </span>
                          <Badge variant="secondary" className="shrink-0 text-[10px]">
                            {item.kind}
                          </Badge>
                        </div>
                        <p className="truncate text-xs text-text-muted">{item.from}</p>
                        <p className="line-clamp-2 text-xs text-text-subtle">{item.summary}</p>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-2" aria-label={t('briefing.sections.sharedHealth')}>
                <h3 className="label-mono flex items-center gap-1.5 text-text-muted">
                  <ShieldCheck className="size-3.5" aria-hidden="true" />
                  {t('briefing.sections.sharedHealth')}
                </h3>
                {data.shared_mailbox_health.length === 0 ? (
                  <p className="border-t border-border-main py-2.5 text-xs text-text-muted">
                    {t('briefing.sections.sharedEmpty')}
                  </p>
                ) : (
                  <div className="divide-y divide-dashed divide-border-main border-y border-border-main">
                    {data.shared_mailbox_health.map(row => {
                      const hasOverdue = row.overdue_count > 0;
                      return (
                        <button
                          key={row.mailbox_id}
                          type="button"
                          onClick={() => {
                            if (row.oldest_unreplied_message_id) {
                              onSelectMessage({
                                mailboxId: row.mailbox_id,
                                mailboxAddress: row.mailbox_address,
                                messageId: row.oldest_unreplied_message_id,
                                threadId: row.oldest_unreplied_message_id,
                                from: row.mailbox_address,
                                subject: row.oldest_unreplied_subject || row.mailbox_address,
                                snippet: '',
                                receivedAt: data.generated_at,
                              });
                            } else {
                              onSelectMailbox(row.mailbox_id);
                            }
                            onOpenChange(false);
                          }}
                          className="flex w-full flex-col gap-1 py-2.5 text-left focus-ring hover:bg-row-hover"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[13px] font-medium text-text-main">
                              {row.display_name || row.mailbox_address}
                            </span>
                            {hasOverdue ? (
                              <Badge
                                variant="outline"
                                className="bg-warning-subtle text-[11px] text-warning"
                              >
                                <AlertTriangle className="mr-1 size-3" aria-hidden="true" />
                                {t('briefing.item.overdueBadge', { count: row.overdue_count })}
                              </Badge>
                            ) : (
                              <Badge variant="secondary" className="text-[11px]">
                                {t('briefing.item.healthyBadge')}
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-text-muted">
                            {t('briefing.item.repliedStats', {
                              inbound: row.inbound_count,
                              replied: row.replied_count,
                            })}
                          </p>
                          {hasOverdue && row.oldest_unreplied_subject ? (
                            <p className="truncate text-xs text-warning">
                              {t('briefing.item.oldestUnreplied', {
                                minutes: row.oldest_unreplied_minutes,
                                subject: row.oldest_unreplied_subject,
                              })}
                            </p>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </DialogBody>

        <DialogFooter className="border-t border-border-subtle pt-3 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            icon={<Bot className="size-4" />}
            onClick={() => {
              onOpenChange(false);
              onOpenBotSettings();
            }}
          >
            {t('briefing.actions.botSettings')}
          </Button>
          <Button
            type="button"
            size="sm"
            icon={<Send className="size-3.5" />}
            disabled={pushFeishu.isPending || briefing.isPending}
            onClick={handlePushFeishu}
          >
            {pushFeishu.isPending
              ? t('briefing.actions.pushingFeishu')
              : t('briefing.actions.pushFeishu')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function KpiStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'default' | 'error' | 'warning';
}) {
  return (
    <div className="border-r border-b border-border-main px-3 py-2.5">
      <p className="label-mono text-text-muted">{label}</p>
      <p
        className={cn(
          'mt-1 text-xl font-medium tabular-nums',
          tone === 'error' && 'text-error',
          tone === 'warning' && 'text-warning'
        )}
      >
        {value}
      </p>
    </div>
  );
}
