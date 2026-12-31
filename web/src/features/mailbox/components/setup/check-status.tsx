'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

import { DomainSetupError } from '@/features/mailbox/components/domains/domain-records';
import { relativeTime, useRelativeTimeFormat } from '@/features/mailbox/components/mail-shared';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import {
  useDomainAutoCheck,
  type DomainAutoCheck,
} from '@/features/mailbox/hooks/use-domain-auto-check';
import { isCheckedInBackground } from '@/features/mailbox/hooks/use-mail-domains';
import { useRefreshMailDomain } from '@/features/mailbox/hooks/use-mailbox';
import type { MailDomain } from '@/features/mailbox/types';
import { isReady, isSwitching } from '@/features/mailbox/utils/setup-step';
import { useT } from '@/i18n';

import { SetupNote } from './setup-frame';

/** A background check older than this means the worker does not reach the domain after all. */
const BACKGROUND_FRESH_MS = 30 * 60_000;

/**
 * Watches a domain that is not ready. A pending zone is only read again, since the DNS provider
 * limits how often it looks for new name servers; a running setup is followed by the list.
 */
export function useDomainWatch(domain: MailDomain): DomainAutoCheck & { limitedByZone: boolean } {
  const refresh = useRefreshMailDomain(useMailOrganizationId());
  const zonePending = domain.zone?.status === 'pending';
  const [asked, setAsked] = useState(false);
  const auto = useDomainAutoCheck(() => refresh.mutateAsync({ domain, action: 'checks' }), {
    enabled: !isReady(domain) && !domain.setting_up && !zonePending,
  });
  const [zoneError, setZoneError] = useState<unknown>(null);
  return {
    ...auto,
    checking: auto.checking || refresh.isPending,
    error: zonePending ? zoneError : auto.error,
    limitedByZone: asked && zonePending && domain.zone_check_limited,
    checkNow: zonePending
      ? () => {
          setAsked(true);
          setZoneError(null);
          refresh.mutateAsync({ domain, action: 'checks' }).catch(setZoneError);
        }
      : auto.checkNow,
  };
}

/** What the last check found, when it was, and who checks next. */
export function CheckStatus({
  domain,
  watch,
  message,
}: {
  domain: MailDomain;
  watch: ReturnType<typeof useDomainWatch>;
  message: string;
}) {
  const t = useT('mailbox');
  const format = useRelativeTimeFormat();
  const now = useMinute(domain.checked_at);
  const checkedAt = domain.checked_at === null ? null : Date.parse(domain.checked_at);
  const background =
    isCheckedInBackground(domain) &&
    domain.verified_at === null &&
    checkedAt !== null &&
    now - checkedAt < BACKGROUND_FRESH_MS;
  const limited = watch.limited || watch.limitedByZone;
  // During a switch the receiving record is missing because it is being replaced.
  const expected = isSwitching(domain) && domain.last_error_code === 'domain.dns_drift';
  return (
    <div className="space-y-3">
      <div className="border-y border-border-main py-4 text-sm">
        {/* Read out only when the finding changes, not on every check. */}
        <p aria-live="polite">{message}</p>
        <p className="mt-1.5 flex min-h-5 items-center gap-1.5 text-[13px] text-text-muted">
          {watch.checking || domain.setting_up ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : null}
          {watch.checking
            ? t('setup.check.checking')
            : checkedAt === null
              ? null
              : t('setup.check.last', { time: relativeTime(format, checkedAt, now) })}
        </p>
      </div>
      {watch.error && !limited ? (
        <SetupNote tone="warning" role="status">
          {t('setup.error.checkFailed')}
        </SetupNote>
      ) : null}
      {limited ? (
        <SetupNote tone="warning" role="status">
          {t('setup.check.limited')}
        </SetupNote>
      ) : watch.stopped ? (
        <SetupNote role="status">{t('setup.check.paused')}</SetupNote>
      ) : null}
      {domain.last_error && !domain.setting_up && !expected ? (
        <DomainSetupError code={domain.last_error_code} detail={domain.last_error} />
      ) : null}
      {background ? (
        <p className="text-[13px] text-text-muted">{t('setup.check.background')}</p>
      ) : null}
    </div>
  );
}

/** The time, each half minute and whenever `key` changes, for "last checked 2 minutes ago". */
function useMinute(key: string | null): number {
  const [now, setNow] = useState(() => Date.now());
  const [seen, setSeen] = useState(key);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  if (seen !== key) {
    setSeen(key);
    setNow(Math.max(now, key === null ? now : Date.parse(key)));
  }
  return now;
}
