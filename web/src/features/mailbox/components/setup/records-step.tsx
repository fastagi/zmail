'use client';

import { useId, useState } from 'react';
import { Download } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { zoneFileSnippet } from '@/features/mailbox/components/domains/domain-records';
import {
  ImportedRecords,
  NameServerList,
  RegistrarGuides,
} from '@/features/mailbox/components/mail-zone-nameservers';
import { saveFile } from '@/features/mailbox/hooks/use-mailbox-admin';
import type { MailDomain, MailZone } from '@/features/mailbox/types';
import { useT } from '@/i18n';

import type { GoToStep } from './company-mail-setup';
import { HandoffButton } from './handoff';
import { ProviderPanel, useDnsProvider } from './provider-panel';
import { RecordCards } from './record-card';
import { AsideSection, SetupNote, StepScreen } from './setup-frame';
import { useHandoff } from './use-handoff-copy';

/** Screen 3: what to change in DNS, by hand or by passing it on. */
export default function RecordsStep({ domain, go }: { domain: MailDomain; go: GoToStep }) {
  if (domain.zone?.status === 'pending') {
    return <NameServersScreen domain={domain} zone={domain.zone} go={go} />;
  }
  return domain.dns_mode === 'external_dns_ses' ? (
    <OwnDNSScreen domain={domain} go={go} />
  ) : (
    <ManagedScreen domain={domain} go={go} />
  );
}

function OwnDNSScreen({ domain, go }: { domain: MailDomain; go: GoToStep }) {
  const t = useT('mailbox');
  const provider = useDnsProvider(domain);
  const handoff = useHandoff(domain, [], provider.guide);
  const name = { domain: domain.name };
  // The API lists only the ownership record first, and the others once it is found.
  const firstPart = domain.records.length <= 1;
  const left = domain.records.filter(record => record.status !== 'ok' && record.content !== '');
  return (
    <StepScreen
      title={
        provider.guide.key === 'other'
          ? t('setup.records.titleUnknown', name)
          : t('setup.provider.title', {
              provider: t(`setup.provider.names.${provider.guide.key}`),
            })
      }
      description={`${t('setup.records.batch', { current: firstPart ? 1 : 2, total: 2 })} · ${
        firstPart
          ? t('setup.records.batchOneHint')
          : t(
              domain.capability === 'send_only'
                ? 'setup.records.batchTwoSendHint'
                : 'setup.records.batchTwoHint',
              name
            )
      }`}
      actions={
        <>
          <Button type="button" onClick={() => go('check')}>
            {t(left.length === 0 ? 'setup.nav.continue' : 'setup.records.done')}
          </Button>
          {left.length === 0 ? null : (
            <HandoffButton label={t('setup.handoff.open')} content={handoff} />
          )}
        </>
      }
      aside={
        <>
          <AsideSection title={t('setup.records.howTitle')}>
            <ol className="list-decimal space-y-1.5 pl-5 text-[13px] leading-5">
              {provider.guide.key === 'other' ? (
                <>
                  <li>{t('setup.records.how1', name)}</li>
                  <li>{t('setup.records.how2')}</li>
                  <li>{t('setup.records.how3')}</li>
                  <li>{t('setup.records.how4')}</li>
                </>
              ) : (
                // The host's own reminders are in the panel; generic advice would contradict them.
                <>
                  <li>
                    {t('setup.provider.how1', {
                      ...name,
                      provider: t(`setup.provider.names.${provider.guide.key}`),
                    })}
                  </li>
                  <li>{t('setup.records.how2')}</li>
                </>
              )}
            </ol>
          </AsideSection>
          <AsideSection title={t('setup.handoff.title')}>
            <p className="text-[13px] leading-5 text-text-muted">{t('setup.handoff.hint')}</p>
            {left.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="max-md:hidden"
                icon={<Download className="size-4" />}
                onClick={() =>
                  saveFile(
                    new Blob([zoneFileSnippet(left)], { type: 'text/plain;charset=utf-8' }),
                    `${domain.name}-records.txt`
                  )
                }
              >
                {t('setup.records.download')}
              </Button>
            ) : null}
          </AsideSection>
        </>
      }
    >
      <div className="md:hidden">
        <SetupNote>{t('setup.records.phoneNote')}</SetupNote>
      </div>
      {left.length === 0 ? null : (
        <ProviderPanel
          domain={domain}
          guide={provider.guide}
          source={provider.source}
          onPick={provider.pick}
        />
      )}
      {domain.records.length === 0 ? (
        <SetupNote role="status">{t('setup.records.noneYet')}</SetupNote>
      ) : (
        <RecordCards records={domain.records} guide={provider.guide} />
      )}
    </StepScreen>
  );
}

/**
 * Changing the name servers moves the whole domain, the website too, so the new ones show only
 * after the copied records were checked.
 */
function NameServersScreen({
  domain,
  zone,
  go,
}: {
  domain: MailDomain;
  zone: MailZone;
  go: GoToStep;
}) {
  const t = useT('mailbox');
  const checkboxId = useId();
  const [checked, setChecked] = useState(false);
  const handoff = useHandoff(domain);
  return (
    <StepScreen
      title={t('setup.nameservers.title', { domain: zone.name })}
      actions={
        <>
          <Button type="button" disabled={!checked} onClick={() => go('check')}>
            {t('setup.nameservers.done')}
          </Button>
          {checked ? <HandoffButton label={t('setup.handoff.open')} content={handoff} /> : null}
        </>
      }
    >
      <SetupNote tone="warning">{t('setup.nameservers.warning', { domain: zone.name })}</SetupNote>
      <ImportedRecords zone={zone} />
      <label htmlFor={checkboxId} className="flex min-h-11 items-center gap-2.5 text-sm">
        <Checkbox
          id={checkboxId}
          checked={checked}
          onCheckedChange={value => setChecked(value === true)}
        />
        {t('setup.nameservers.confirm')}
      </label>
      {checked ? (
        <div className="space-y-4">
          <p className="text-sm">{t('setup.nameservers.revealed', { domain: zone.name })}</p>
          <NameServerList servers={zone.name_servers} />
          <RegistrarGuides zone={zone} />
        </div>
      ) : null}
    </StepScreen>
  );
}

function ManagedScreen({ domain, go }: { domain: MailDomain; go: GoToStep }) {
  const t = useT('mailbox');
  return (
    <StepScreen
      title={t('setup.records.managedTitle', { domain: domain.name })}
      description={t('setup.records.managed')}
      actions={
        <Button type="button" onClick={() => go('check')}>
          {t('setup.nav.continue')}
        </Button>
      }
    >
      <RecordCards records={domain.records} />
    </StepScreen>
  );
}
