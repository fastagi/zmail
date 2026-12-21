'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { getMailZoneDnsRoute } from '@/constants/routes';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import { useRefreshMailDomain } from '@/features/mailbox/hooks/use-mailbox';
import type { MailDomain } from '@/features/mailbox/types';
import { isReady } from '@/features/mailbox/utils/setup-step';
import { useT } from '@/i18n';

import { CheckStatus, useDomainWatch } from './check-status';
import type { GoToStep } from './company-mail-setup';
import { HandoffButton } from './handoff';
import { RecordCards } from './record-card';
import { AsideSection, SetupNote, StepScreen } from './setup-frame';
import { useHandoff } from './use-handoff-copy';

const SLOW_AFTER_MS = 24 * 60 * 60_000;

/** Screen 4: looks for the records while the page is open, and says what each finding means. */
export default function CheckStep({ domain, go }: { domain: MailDomain; go: GoToStep }) {
  const t = useT('mailbox');
  if (!isReady(domain)) return <Waiting domain={domain} go={go} />;
  return (
    <StepScreen
      title={t('setup.check.verified', { domain: domain.name })}
      description={t('setup.check.verifiedHint')}
      actions={
        <Button type="button" onClick={() => go('mailboxes')}>
          {t('setup.nav.continue')}
        </Button>
      }
    >
      <SetupNote tone="success" role="status">
        <span className="flex items-center gap-2">
          <Check className="size-4 shrink-0" aria-hidden="true" />
          {t('setup.records.allFound')}
        </span>
      </SetupNote>
    </StepScreen>
  );
}

function Waiting({ domain, go }: { domain: MailDomain; go: GoToStep }) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const watch = useDomainWatch(domain);
  const setup = useRefreshMailDomain(organizationId);
  const handoff = useHandoff(domain);
  const [openedAt] = useState(() => Date.now());
  const [openedWith] = useState(domain.records.length);
  const ownDNS = domain.dns_mode === 'external_dns_ses';
  const zonePending = domain.zone?.status === 'pending';
  const left = domain.records.filter(record => record.status !== 'ok');
  // The ownership record was found while the page was open, and the API now lists the rest.
  const nextPart = ownDNS && openedWith <= 1 && domain.records.length > 1;
  const slow =
    ownDNS &&
    domain.verified_at === null &&
    openedAt - Date.parse(domain.created_at) >= SLOW_AFTER_MS;
  const message = domain.setting_up
    ? t('setup.check.settingUp')
    : zonePending
      ? t('setup.check.zoneWaiting', { zone: domain.zone?.name ?? domain.name })
      : nextPart
        ? t('setup.check.partDone')
        : left.some(record => record.status === 'conflict')
          ? t('setup.check.conflict')
          : t('setup.check.waiting');

  return (
    <StepScreen
      title={t('setup.check.title', { domain: domain.name })}
      actions={
        <>
          {nextPart ? (
            <Button type="button" onClick={() => go('records')}>
              {t('setup.check.partAction')}
            </Button>
          ) : (
            <Button
              type="button"
              loading={watch.checking}
              disabled={domain.setting_up}
              onClick={watch.checkNow}
            >
              {t('setup.check.action')}
            </Button>
          )}
          {ownDNS || zonePending ? (
            nextPart ? null : (
              <Button type="button" variant="outline" onClick={() => go('records')}>
                {t('setup.check.toRecords')}
              </Button>
            )
          ) : (
            <Button
              type="button"
              variant="outline"
              loading={setup.isPending}
              disabled={domain.setting_up || watch.checking}
              onClick={() => setup.mutate({ domain, action: 'setups' })}
            >
              {t('setup.check.setupAgain')}
            </Button>
          )}
        </>
      }
      aside={
        ownDNS && left.length > 0 ? (
          <AsideSection title={t('setup.handoff.title')}>
            <p className="text-[13px] leading-5 text-text-muted">{t('setup.handoff.hint')}</p>
            <HandoffButton label={t('setup.handoff.open')} content={handoff} />
          </AsideSection>
        ) : undefined
      }
    >
      <CheckStatus domain={domain} watch={watch} message={message} />
      {setup.error ? (
        <p role="alert" className="text-sm text-error">
          {t('setup.error.checkFailed')}
        </p>
      ) : null}
      {slow ? (
        <section className="space-y-1.5 text-sm">
          <h2 className="font-medium">{t('setup.check.slowTitle')}</h2>
          <ul className="list-disc space-y-1 pl-5 text-text-muted">
            <li>{t('setup.check.slow1', { domain: domain.name })}</li>
            <li>{t('setup.check.slow2', { domain: domain.name })}</li>
            <li>{t('setup.check.slow3')}</li>
          </ul>
        </section>
      ) : null}
      {zonePending || nextPart ? null : <RecordCards records={domain.records} />}
      {domain.zone && !zonePending && left.some(record => record.status === 'conflict') ? (
        <Button asChild size="sm" variant="outline">
          <Link href={mailOrganizationHref(getMailZoneDnsRoute(domain.zone.id), organizationId)}>
            {t('domain.dnsRecords')}
          </Link>
        </Button>
      ) : null}
    </StepScreen>
  );
}
