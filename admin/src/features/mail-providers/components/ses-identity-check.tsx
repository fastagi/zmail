import { CircleCheck, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/status-badge';
import {
  sesIdentityCheckErrorKey,
  useSESIdentityCheck,
} from '@/features/mail-providers/hooks/use-ses-identity-check';
import type {
  SESIdentityCheck as SESIdentityCheckResult,
  SESIdentityCheckItem,
} from '@/features/mail-providers/ses-identity-types';
import { cn } from '@/lib/cn';

const statusTones = {
  pass: 'success',
  info: 'neutral',
  warn: 'warning',
  fail: 'danger',
} as const;

/**
 * Checks, before a test send, whether Amazon SES can send from the From address: the address or
 * domain identity, its verification, DKIM, and MAIL FROM, each with the fix to apply.
 */
export function SESIdentityCheck({ address, invalid }: { address: string; invalid: boolean }) {
  const { t } = useTranslation();
  const check = useSESIdentityCheck();
  const result = check.data;

  return (
    <section
      aria-labelledby="ses-identity-check-title"
      className="mt-5 border-t border-border pt-5 text-sm"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 id="ses-identity-check-title" className="font-medium text-foreground">
            {t('mailProviders.sesIdentity.title')}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('mailProviders.sesIdentity.description', { address })}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={check.isPending || invalid}
          onClick={() => check.mutate(address)}
        >
          <ShieldCheck aria-hidden="true" />
          {check.isPending
            ? t('mailProviders.sesIdentity.checking')
            : t('mailProviders.sesIdentity.check')}
        </Button>
      </div>
      {invalid ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('mailProviders.sesIdentity.invalid')}
        </p>
      ) : null}
      {check.isError ? (
        <p role="alert" className="mt-3 text-destructive">
          {t(sesIdentityCheckErrorKey(check.error))}
        </p>
      ) : null}
      {result ? <SESIdentityResult result={result} /> : null}
    </section>
  );
}

function SESIdentityResult({ result }: { result: SESIdentityCheckResult }) {
  const { t } = useTranslation();

  if (result.outcome !== 'checked') {
    const rejected = result.outcome === 'rejected';
    return (
      <div
        role="alert"
        className={cn(
          'mt-4 flex items-start gap-3 rounded-lg border px-4 py-3.5',
          rejected
            ? 'border-danger/30 bg-danger-subtle text-danger-strong'
            : 'border-warning/30 bg-warning-subtle text-warning-strong',
        )}
      >
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <p className="font-medium">
            {rejected
              ? t('mailProviders.sesIdentity.rejectedTitle')
              : t('mailProviders.sesIdentity.unavailableTitle')}
          </p>
          <p className="mt-0.5 text-xs opacity-90">
            {rejected
              ? t('mailProviders.sesIdentity.rejectedDescription', { region: result.region })
              : t('mailProviders.sesIdentity.unavailableDescription')}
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

  return (
    <div className="mt-4 grid gap-3">
      <div
        role="status"
        className={cn(
          'flex items-start gap-3 rounded-lg border px-4 py-3.5',
          result.sendable
            ? 'border-success/30 bg-success-subtle text-success-strong'
            : 'border-danger/30 bg-danger-subtle text-danger-strong',
        )}
      >
        {result.sendable ? (
          <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        ) : (
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        )}
        <div className="min-w-0">
          <p className="font-medium">
            {result.sendable
              ? t('mailProviders.sesIdentity.sendable', { address: result.address })
              : t('mailProviders.sesIdentity.notSendable', { address: result.address })}
          </p>
          <p className="mt-0.5 text-xs opacity-90">
            {t('mailProviders.sesIdentity.checkedIn', { region: result.region })}
          </p>
        </div>
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {result.checks.map((item) => (
          <CheckRow key={item.check} item={item} region={result.region} />
        ))}
      </ul>
    </div>
  );
}

function CheckRow({ item, region }: { item: SESIdentityCheckItem; region: string }) {
  const { t } = useTranslation();
  return (
    <li className="grid gap-2 px-4 py-3 sm:grid-cols-[9rem_1fr]">
      <div className="flex items-center gap-2 sm:flex-col sm:items-start sm:gap-1">
        <span className="font-medium text-foreground">
          {t(`mailProviders.sesIdentity.checks.${item.check}`)}
        </span>
        <StatusBadge tone={statusTones[item.status]}>
          {t(`mailProviders.sesIdentity.statuses.${item.status}`)}
        </StatusBadge>
      </div>
      <div className="min-w-0">
        <p className="text-muted-foreground">
          {t(`mailProviders.sesIdentity.codes.${item.code}`, { identity: item.identity, region })}
        </p>
        {item.records.length > 0 ? (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">{t('mailProviders.sesIdentity.records')}</caption>
              <thead className="text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    {t('mailProviders.sesIdentity.recordType')}
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    {t('mailProviders.sesIdentity.recordName')}
                  </th>
                  <th scope="col" className="py-1 font-medium">
                    {t('mailProviders.sesIdentity.recordValue')}
                  </th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {item.records.map((record) => (
                  <tr key={`${record.type}:${record.name}:${record.value}`}>
                    <td className="py-1 pr-3 align-top">{record.type}</td>
                    <td className="break-all py-1 pr-3 align-top">{record.name}</td>
                    <td className="break-all py-1 align-top">{record.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </li>
  );
}
