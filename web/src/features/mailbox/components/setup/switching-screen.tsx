'use client';

import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { getMailZoneDnsRoute } from '@/constants/routes';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import { useMailDomainPreview } from '@/features/mailbox/hooks/use-mail-domains';
import { useRefreshMailDomain } from '@/features/mailbox/hooks/use-mailbox';
import type { MailDomain } from '@/features/mailbox/types';
import { plainDnsText } from '@/features/mailbox/utils/dns-handoff';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { useT } from '@/i18n';

import { CheckStatus, useDomainWatch } from './check-status';
import type { GoToStep } from './company-mail-setup';
import { HandoffButton } from './handoff';
import { RecordCards } from './record-card';
import { SetupNote, StepScreen } from './setup-frame';
import { useHandoff } from './use-handoff-copy';

/** The switch is under way: what to delete and add in DNS, and the checks until mail arrives here. */
export function SwitchingScreen({
  domain,
  service,
  go,
}: {
  domain: MailDomain;
  service: string | null;
  go: GoToStep;
}) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const watch = useDomainWatch(domain);
  const finish = useRefreshMailDomain(organizationId);
  const preview = useMailDomainPreview(organizationId, domain.name);
  const ownDNS = domain.dns_mode === 'external_dns_ses';
  const ours = new Set(
    domain.records
      .filter(record => record.purpose === 'receiving')
      .map(record => record.content.toLowerCase().replace(/\.$/u, ''))
  );
  const isOurs = (host: string) =>
    ours.has(host) || (!ownDNS && host.endsWith('.mx.cloudflare.net'));
  const old = (preview.data?.existing_mx ?? []).filter(host => !isOurs(host));
  const handoff = useHandoff(domain, old);
  // An empty answer is also what a failed lookup gives; only our own record there settles it.
  const cleared = old.length === 0 && (preview.data?.existing_mx.length ?? 0) > 0;
  const name = { domain: domain.name };

  const recheck = () => {
    watch.checkNow();
    void preview.refetch();
  };

  return (
    <StepScreen
      title={t('setup.switch.movingTitle', name)}
      description={t('setup.switch.movingHint')}
      actions={
        ownDNS ? (
          <>
            <Button type="button" loading={watch.checking} onClick={recheck}>
              {t('setup.check.action')}
            </Button>
            <HandoffButton label={t('setup.switch.handoff')} content={handoff} />
          </>
        ) : (
          <>
            <Button
              type="button"
              loading={finish.isPending || domain.setting_up}
              onClick={() => finish.mutate({ domain, action: 'setups' })}
            >
              {t('setup.switch.finish')}
            </Button>
            <Button type="button" variant="outline" onClick={() => go('check')}>
              {t('setup.check.toRecords')}
            </Button>
          </>
        )
      }
    >
      <section className="space-y-2 border-y border-border-main py-4 text-sm">
        <h2 className="text-[15px] font-medium tracking-[-0.015em] text-text-main">
          {t('setup.switch.deleteTitle')}
        </h2>
        {old.length > 0 ? (
          <ul className="space-y-1 font-mono text-xs">
            {old.map(host => (
              <li key={host} className="break-all">
                {plainDnsText(host)}
              </li>
            ))}
          </ul>
        ) : (
          <p>{cleared ? t('setup.switch.deleteNone') : t('setup.switch.deleteUnknown', name)}</p>
        )}
        {ownDNS || cleared ? null : domain.zone ? (
          <Button asChild size="sm" variant="outline">
            <Link href={mailOrganizationHref(getMailZoneDnsRoute(domain.zone.id), organizationId)}>
              {t('setup.switch.openDns')}
            </Link>
          </Button>
        ) : (
          <p className="text-text-muted">
            {domain.dns_mode === 'cloudflare_byo'
              ? t('setup.switch.deleteByo')
              : t('setup.switch.deleteOperator', name)}
          </p>
        )}
      </section>
      <section className="space-y-2.5">
        <h2 className="text-[15px] font-medium tracking-[-0.015em] text-text-main">
          {t(ownDNS ? 'setup.switch.addTitle' : 'setup.switch.finishTitle')}
        </h2>
        {ownDNS ? (
          <RecordCards records={domain.records} />
        ) : (
          <p className="text-sm text-text-muted">{t('setup.switch.finishHint')}</p>
        )}
      </section>
      <CheckStatus
        domain={domain}
        watch={watch}
        message={t(domain.setting_up ? 'setup.check.settingUp' : 'setup.switch.waiting')}
      />
      {finish.error ? (
        <p role="alert" className="text-sm text-error">
          {t(resolveMailboxErrorKey(finish.error))}
        </p>
      ) : null}
      <SetupNote tone="warning">
        {t('setup.switch.keepOld', { service: service ?? t('setup.service.unknown') })}
      </SetupNote>
      <p className="text-[13px] text-text-muted">{t('setup.switch.rollback')}</p>
    </StepScreen>
  );
}
