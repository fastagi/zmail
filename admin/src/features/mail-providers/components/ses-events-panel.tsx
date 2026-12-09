import { Copy, Inbox, RotateCw, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/status-badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useOperatorSESEvents } from '@/features/mail-providers/hooks/use-mail-providers';
import type { OperatorMailProvider, SESDeliveryEventType } from '@/features/mail-providers/types';
import { copyText } from '@/lib/clipboard';
import { cn } from '@/lib/cn';

const sesEventsPath = '/v1/mail-delivery-events/ses';

const eventTones: Record<SESDeliveryEventType, 'danger' | 'neutral' | 'success' | 'warning'> = {
  accepted: 'neutral',
  delivered: 'success',
  deferred: 'warning',
  bounced: 'danger',
  failed: 'danger',
  rejected: 'danger',
  complained: 'danger',
};

/**
 * Amazon SNS delivery events for the SES provider card: a setup checklist while no SNS topic is
 * allowed, and the most recent stored SES events once one is.
 */
export function SESEventsPanel({ provider }: { provider: OperatorMailProvider }) {
  const wired = provider.sns_events_configured === true;
  return (
    <div className="border-t border-border px-5 py-4 text-sm">
      {wired ? <SESRecentEvents provider={provider} /> : <SESEventsSetup provider={provider} />}
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const { t } = useTranslation();
  const copy = async () => {
    if (await copyText(value)) {
      toast.success(t('mailProviders.sesEvents.copied'));
    } else {
      toast.error(t('mailProviders.sesEvents.copyFailed'));
    }
  };
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 shrink-0 px-2"
      aria-label={label}
      title={label}
      onClick={() => void copy()}
    >
      <Copy aria-hidden="true" className="size-3.5" />
    </Button>
  );
}

function CallbackURL({ provider }: { provider: OperatorMailProvider }) {
  const { t } = useTranslation();
  const url = provider.sns_callback_url;
  const path = provider.sns_callback_path || sesEventsPath;
  const value = url || path;
  const reachable = url
    ? /^https:\/\//i.test(url) && !/\/\/(localhost|127\.|\[::1\])/i.test(url)
    : false;

  return (
    <div className="mt-1.5">
      <div className="flex items-center gap-1 rounded-md border border-border bg-muted/40 py-1 pl-2.5 pr-1">
        <code className="min-w-0 flex-1 break-all text-xs" data-testid="ses-callback-url">
          {value}
        </code>
        <CopyButton value={value} label={t('mailProviders.sesEvents.copyCallback')} />
      </div>
      {!url ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {t('mailProviders.sesEvents.callbackPathOnly')}
        </p>
      ) : !reachable ? (
        <p className="mt-1 text-xs text-warning-strong">
          {t('mailProviders.sesEvents.callbackNotPublic')}
        </p>
      ) : null}
    </div>
  );
}

function EnvVariable({ name, value }: { name: string; value: string }) {
  const { t } = useTranslation();
  const line = `${name}=${value}`;
  return (
    <div className="mt-1.5 flex items-center gap-1 rounded-md border border-border bg-muted/40 py-1 pl-2.5 pr-1">
      <code className="min-w-0 flex-1 break-all text-xs">{line}</code>
      <CopyButton value={line} label={t('mailProviders.sesEvents.copyVariable', { name })} />
    </div>
  );
}

function SESEventsSetup({ provider }: { provider: OperatorMailProvider }) {
  const { t } = useTranslation();
  const region = provider.region || t('mailProviders.sesEvents.yourRegion');
  const configurationSet =
    provider.configuration_set || t('mailProviders.sesEvents.configurationSetPlaceholder');

  return (
    <section aria-labelledby="ses-events-setup-title">
      <h3 id="ses-events-setup-title" className="font-medium">
        {t('mailProviders.sesEvents.setupTitle')}
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        {t('mailProviders.sesEvents.setupDescription')}
      </p>
      <ol className="mt-3 grid list-decimal gap-3 pl-5">
        <li>
          <p>{t('mailProviders.sesEvents.steps.topic', { region })}</p>
        </li>
        <li>
          <p>{t('mailProviders.sesEvents.steps.subscribe')}</p>
          <CallbackURL provider={provider} />
        </li>
        <li>
          <p>{t('mailProviders.sesEvents.steps.destination', { configurationSet })}</p>
        </li>
        <li>
          <p>{t('mailProviders.sesEvents.steps.variables')}</p>
          <EnvVariable
            name="MAILBOX_SES_CONFIGURATION_SET"
            value={provider.configuration_set || '<configuration-set>'}
          />
          <EnvVariable name="MAILBOX_SES_SNS_TOPIC_ARN" value="<topic-arn>" />
        </li>
        <li>
          <p>{t('mailProviders.sesEvents.steps.restart')}</p>
        </li>
      </ol>
    </section>
  );
}

function SESRecentEvents({ provider }: { provider: OperatorMailProvider }) {
  const { t, i18n } = useTranslation();
  const events = useOperatorSESEvents();
  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'medium' }),
    [i18n.language],
  );
  const format = (value: string) => dateFormat.format(new Date(value));

  return (
    <section aria-labelledby="ses-events-recent-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 id="ses-events-recent-title" className="font-medium">
            {t('mailProviders.sesEvents.recentTitle')}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {events.data?.last_received_at
              ? t('mailProviders.sesEvents.lastReceived', {
                  time: format(events.data.last_received_at),
                })
              : t('mailProviders.sesEvents.recentDescription')}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={events.isFetching}
          onClick={() => void events.refetch()}
        >
          <RotateCw aria-hidden="true" className={cn(events.isFetching && 'animate-spin')} />
          {t('mailProviders.sesEvents.refresh')}
        </Button>
      </div>

      {!provider.configuration_set ? (
        <p className="mt-2 flex items-start gap-2 text-xs text-warning-strong">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {t('mailProviders.sesEvents.noConfigurationSet')}
        </p>
      ) : null}

      <details className="mt-2 text-xs text-muted-foreground">
        <summary className="cursor-pointer">{t('mailProviders.sesEvents.callbackLabel')}</summary>
        <CallbackURL provider={provider} />
      </details>

      {events.isPending ? (
        <p className="mt-3 text-xs text-muted-foreground" aria-busy="true">
          {t('mailProviders.sesEvents.loading')}
        </p>
      ) : events.isError ? (
        <p role="alert" className="mt-3 text-xs text-destructive">
          {t('mailProviders.sesEvents.unavailable')}
        </p>
      ) : events.data.events.length === 0 ? (
        <div role="status" className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
          <Inbox aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <p>{t('mailProviders.sesEvents.empty')}</p>
        </div>
      ) : (
        <div className="mt-3 -mx-5">
          <Table aria-labelledby="ses-events-recent-title">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">
                  {t('mailProviders.sesEvents.columns.received')}
                </TableHead>
                <TableHead>{t('mailProviders.sesEvents.columns.type')}</TableHead>
                <TableHead>{t('mailProviders.sesEvents.columns.detail')}</TableHead>
                <TableHead className="pr-5">
                  {t('mailProviders.sesEvents.columns.messageId')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.data.events.map((event, index) => (
                <TableRow key={`${event.received_at}-${event.provider_message_id}-${index}`}>
                  <TableCell className="whitespace-nowrap pl-5 text-xs">
                    <time dateTime={event.received_at} title={event.occurred_at}>
                      {format(event.received_at)}
                    </time>
                  </TableCell>
                  <TableCell>
                    <StatusBadge tone={eventTones[event.type]}>
                      {t(`mailProviders.sesEvents.types.${event.type}`)}
                    </StatusBadge>
                  </TableCell>
                  <TableCell className="text-xs">
                    {event.detail ? <code>{event.detail}</code> : '—'}
                  </TableCell>
                  <TableCell className="max-w-48 pr-5">
                    <code className="block truncate text-xs" title={event.provider_message_id}>
                      {event.provider_message_id || '—'}
                    </code>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
