'use client';

import { useId, useState, type ReactNode } from 'react';
import { ArrowRight, Download } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { saveFile } from '@/features/mailbox/hooks/use-mailbox-admin';
import { useMailDomainPreview } from '@/features/mailbox/hooks/use-mail-domains';
import { useEnableReceiving, useListDnsRecords } from '@/features/mailbox/hooks/use-mailbox';
import type { MailDomain } from '@/features/mailbox/types';
import { plainDnsText } from '@/features/mailbox/utils/dns-handoff';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { isReady } from '@/features/mailbox/utils/setup-step';
import { useT } from '@/i18n';

import type { GoToStep } from './company-mail-setup';
import { CopyTextButton } from './copy-text-button';
import { AsideSection, CheckLine, SetupNote, StepScreen } from './setup-frame';
import { SwitchingScreen } from './switching-screen';
import { useServiceName } from './use-service-name';

/**
 * Screen 7: moving incoming mail here. Until someone confirms it on this page, the domain's MX
 * records stay as they are; without a mailbox it cannot start, since every message would bounce.
 */
export default function SwitchStep({
  domain,
  mailboxCount,
  go,
}: {
  domain: MailDomain;
  mailboxCount: number;
  go: GoToStep;
}) {
  const t = useT('mailbox');
  // The service as it was before the switch; afterwards DNS no longer names it.
  const [service, setService] = useState<string | null>(null);
  if (!isReady(domain)) return <SwitchingScreen domain={domain} service={service} go={go} />;
  if (domain.capability === 'send_receive') {
    return (
      <StepScreen
        title={t('setup.switch.doneTitle', { domain: domain.name })}
        description={t('setup.switch.doneHint')}
        actions={
          <Button type="button" onClick={() => go(mailboxCount > 0 ? 'test' : 'mailboxes')}>
            {t('setup.nav.continue')}
          </Button>
        }
      >
        <SetupNote tone="warning">
          {t('setup.switch.keepOld', { service: service ?? t('setup.service.unknown') })}
        </SetupNote>
        <p className="text-[13px] text-text-muted">{t('setup.switch.rollback')}</p>
      </StepScreen>
    );
  }
  if (mailboxCount === 0) {
    return (
      <StepScreen
        title={t('setup.switch.title')}
        actions={
          <>
            <Button type="button" onClick={() => go('mailboxes')}>
              {t('setup.switch.toMailboxes')}
            </Button>
            <Button type="button" variant="outline" disabled>
              {t('setup.switch.action')}
            </Button>
          </>
        }
      >
        <SetupNote tone="warning" role="status">
          {t('setup.switch.notReady')}
        </SetupNote>
      </StepScreen>
    );
  }
  return (
    <ConfirmScreen domain={domain} mailboxCount={mailboxCount} go={go} onStarting={setService} />
  );
}

/** The domain's MX records as they are: with priorities where Zmail can read the zone itself. */
function useCurrentMx(domain: MailDomain) {
  const organizationId = useMailOrganizationId();
  const preview = useMailDomainPreview(organizationId, domain.name);
  const zone = useListDnsRecords(organizationId, domain.zone?.id ?? 0);
  const hosts = preview.data?.existing_mx ?? [];
  const exact = (zone.data ?? []).filter(
    record => record.type === 'MX' && record.name.toLowerCase() === domain.name
  );
  return {
    hosts: hosts.length > 0 ? hosts : exact.map(record => record.content),
    lines:
      exact.length > 0
        ? exact.map(record => `${domain.name} MX ${record.priority ?? ''} ${record.content}`)
        : hosts.map(host => `${domain.name} MX ${plainDnsText(host)}`),
    withPriority: exact.length > 0 && exact.every(record => record.priority !== undefined),
    loading: preview.isPending || (domain.zone !== null && zone.isPending),
    looking: preview.isFetching,
    lookAgain: () => void preview.refetch(),
  };
}

function ConfirmScreen({
  domain,
  mailboxCount,
  go,
  onStarting,
}: {
  domain: MailDomain;
  mailboxCount: number;
  go: GoToStep;
  onStarting: (service: string) => void;
}) {
  const t = useT('mailbox');
  const fieldId = useId();
  const serviceName = useServiceName();
  const enable = useEnableReceiving(useMailOrganizationId());
  const mx = useCurrentMx(domain);
  const [saved, setSaved] = useState(false);
  const [typed, setTyped] = useState('');
  const [listed, setListed] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const service = serviceName(mx.hosts);
  const oldRecords = `${mx.lines.join('\n')}\n`;
  const confirmed =
    !mx.loading &&
    saved &&
    listed &&
    understood &&
    typed.trim().toLowerCase().replace(/\.$/u, '') === domain.name;

  const start = () => {
    if (!confirmed || enable.isPending) return;
    onStarting(service);
    enable.mutate(domain.id);
  };

  return (
    <StepScreen
      title={t('setup.switch.title')}
      description={t('setup.switch.body', { domain: domain.name, service })}
      actions={
        <>
          <Button type="button" loading={enable.isPending} disabled={!confirmed} onClick={start}>
            {t('setup.switch.action')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={enable.isPending}
            onClick={() => go('test')}
          >
            {t('setup.switch.notYet')}
          </Button>
        </>
      }
      aside={
        <div className="space-y-4">
          <SetupNote tone="warning">
            <p className="font-medium">{t('setup.switch.warnTitle')}</p>
            <p>{t('setup.switch.keepOld', { service })}</p>
          </SetupNote>
          <div className="space-y-1.5">
            <Label htmlFor={fieldId}>{t('setup.switch.typeLabel')}</Label>
            <Input
              id={fieldId}
              value={typed}
              disabled={enable.isPending}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={domain.name}
              onChange={event => setTyped(event.target.value)}
            />
          </div>
          <CheckLine checked={listed} disabled={enable.isPending} onChange={setListed}>
            {t('setup.mailboxes.allListed')}
          </CheckLine>
          <CheckLine checked={understood} disabled={enable.isPending} onChange={setUnderstood}>
            {t('setup.switch.understand', { service })}
          </CheckLine>
          <p className="text-[13px] leading-5 text-text-muted">{t('setup.switch.rollback')}</p>
        </div>
      }
    >
      <section className="@container space-y-3 border-y border-border-main py-4">
        <h2 className="text-[15px] font-medium tracking-[-0.015em] text-text-main">
          {t('setup.switch.changesTitle')}
        </h2>
        <div className="grid gap-4 text-sm @lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @lg:items-center">
          <div className="min-w-0 space-y-1">
            <p className="label-mono text-text-muted">{t('setup.switch.remove')}</p>
            {mx.loading ? (
              <p role="status">{t('setup.switch.loading')}</p>
            ) : mx.hosts.length === 0 ? (
              <p>{t('setup.switch.unknownMx', { domain: domain.name })}</p>
            ) : (
              <>
                <p className="font-medium break-words">{service}</p>
                <ul className="font-mono text-xs">
                  {mx.hosts.map(host => (
                    <li key={host} className="break-all">
                      {plainDnsText(host)}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <ArrowRight
            className="size-4 rotate-90 text-text-muted @lg:rotate-0"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1">
            <p className="label-mono text-text-muted">{t('setup.switch.add')}</p>
            <p>
              {t(
                domain.dns_mode === 'external_dns_ses'
                  ? 'setup.switch.addLater'
                  : 'setup.switch.addManaged'
              )}
            </p>
          </div>
        </div>
      </section>
      <AsideSection title={t('setup.switch.beforeTitle')}>
        <ul className="divide-y divide-dashed divide-border-main">
          <Task
            title={t('setup.switch.saveTitle')}
            hint={
              mx.hosts.length > 0 && !mx.withPriority
                ? `${t('setup.switch.save')} ${t('setup.switch.noPriority')}`
                : t('setup.switch.save')
            }
          >
            {mx.hosts.length > 0 ? (
              <>
                <CopyTextButton
                  value={oldRecords}
                  text={t('setup.switch.copyOld')}
                  copiedText={t('setup.records.copied')}
                  onCopied={() => setSaved(true)}
                />
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="max-sm:h-10"
                  icon={<Download className="size-3.5" />}
                  onClick={() => {
                    saveFile(
                      new Blob([oldRecords], { type: 'text/plain;charset=utf-8' }),
                      `${domain.name}-old-mx.txt`
                    );
                    setSaved(true);
                  }}
                >
                  {t('setup.switch.downloadOld')}
                </Button>
              </>
            ) : mx.loading ? null : (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="max-sm:h-10"
                loading={mx.looking}
                onClick={mx.lookAgain}
              >
                {t('setup.switch.lookupAgain')}
              </Button>
            )}
            <div className="basis-full">
              {/* Ticked by copying or downloading; by hand when there is nothing to copy. */}
              <CheckLine
                checked={saved}
                disabled={mx.loading || enable.isPending || (mx.hosts.length > 0 && !saved)}
                onChange={setSaved}
              >
                {t('setup.switch.saved')}
              </CheckLine>
            </div>
          </Task>
          <Task title={t('setup.switch.listTitle')} hint={t('setup.switch.list')}>
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="max-sm:h-10"
              onClick={() => go('mailboxes')}
            >
              {t('setup.switch.listCount', { count: mailboxCount })}
            </Button>
          </Task>
          <Task title={t('setup.switch.ttlTitle')} hint={t('setup.switch.ttl')}>
            <span className="label-mono text-text-muted">{t('setup.switch.optional')}</span>
          </Task>
        </ul>
      </AsideSection>
      {enable.error ? (
        <p role="alert" className="text-sm text-error">
          {t(resolveMailboxErrorKey(enable.error))}
        </p>
      ) : null}
    </StepScreen>
  );
}

function Task({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3.5 text-sm">
      <div className="min-w-0 flex-[1_1_260px]">
        <h3 className="font-medium">{title}</h3>
        <p className="text-[13px] leading-5 text-text-muted">{hint}</p>
      </div>
      {children}
    </li>
  );
}
