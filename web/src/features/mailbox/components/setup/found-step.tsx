'use client';

import { useState } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { ROUTES } from '@/constants/routes';
import { connectDomainErrorKey } from '@/features/mailbox/components/domains/use-connect-domain-form';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { mailOrganizationHref } from '@/features/mailbox/hooks/use-mail-organization';
import { useConnectMailDomain, usePreviewMailDomain } from '@/features/mailbox/hooks/use-mailbox';
import {
  capabilityFor,
  deriveStep,
  type ExistingMailAnswer,
} from '@/features/mailbox/utils/setup-step';
import { plainDnsText } from '@/features/mailbox/utils/dns-handoff';
import { useT } from '@/i18n';

import type { DomainLookup, GoToStep } from './company-mail-setup';
import { SetupNote, StepScreen } from './setup-frame';

const answers = [
  ['yes', 'setup.found.mxYes'],
  ['no', 'setup.found.mxNo'],
  ['unsure', 'setup.found.mxUnsure'],
] as const satisfies readonly (readonly [ExistingMailAnswer, string])[];

/**
 * Screen 2: who receives the domain's mail today, and connecting it. An empty answer is what a
 * failed lookup gives too, so the person is asked before anything assumes there is no mail.
 */
export default function FoundStep({
  lookup,
  ownDNS,
  onLookup,
  go,
}: {
  lookup: DomainLookup;
  ownDNS: boolean;
  onLookup: (lookup: DomainLookup) => void;
  go: GoToStep;
}) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const connect = useConnectMailDomain(organizationId);
  const preview = usePreviewMailDomain(organizationId);
  const [answer, setAnswer] = useState<ExistingMailAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const domain = lookup.name;
  const hosts = lookup.preview?.existing_mx ?? [];
  const capability = capabilityFor(lookup.preview, answer);
  const cname = lookup.preview?.has_cname_conflict === true;
  const elsewhere = capability === 'send_only';

  const retry = async () => {
    try {
      onLookup({ name: domain, preview: await preview.mutateAsync(domain) });
    } catch {
      // The note above already says the lookup did not work.
    }
  };

  const submit = async () => {
    if (capability === null || connect.isPending) return;
    setError(null);
    try {
      const connected = await connect.mutateAsync({ name: domain, capability });
      go(
        deriveStep({ domain: connected, mailboxCount: 0, received: false, sent: false }),
        connected.id
      );
    } catch (failure) {
      setError(t(connectDomainErrorKey(failure)));
    }
  };

  return (
    <StepScreen
      title={t('setup.found.title', { domain })}
      actions={
        <>
          {cname ? null : elsewhere ? (
            <Button asChild>
              <Link href={mailOrganizationHref(ROUTES.CONSOLE.MAIL_DOMAIN, organizationId)}>
                {t('setup.found.openDomains')}
              </Link>
            </Button>
          ) : (
            <Button
              type="button"
              loading={connect.isPending}
              disabled={capability === null}
              onClick={() => void submit()}
            >
              {t('setup.found.action', { domain })}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => go('domain')}>
            {t('setup.nav.back')}
          </Button>
        </>
      }
    >
      {cname ? (
        <SetupNote tone="warning" role="alert">
          {t('setup.found.cname', { domain })}
        </SetupNote>
      ) : (
        <>
          <section className="space-y-1.5 rounded-2xl p-4 shadow-hairline">
            <h2 className="text-[15px] font-semibold">{t('setup.found.mailTitle')}</h2>
            <p className="text-sm break-words">
              {lookup.preview === null
                ? t('setup.found.lookupFailed', { domain })
                : hosts.length === 0
                  ? t('setup.found.mxNone', { domain })
                  : capability === 'send_receive'
                    ? t('setup.found.mxHere', { domain })
                    : t('setup.found.mxOther', {
                        domain,
                        service: plainDnsText(hosts[0] ?? ''),
                      })}
            </p>
            {lookup.preview === null ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2"
                loading={preview.isPending}
                onClick={() => void retry()}
              >
                {t('setup.found.lookupRetry')}
              </Button>
            ) : null}
          </section>
          {hosts.length === 0 ? (
            <fieldset className="space-y-2" disabled={connect.isPending}>
              <legend className="text-sm font-medium">{t('setup.found.mxAsk', { domain })}</legend>
              <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                {answers.map(([value, label]) => (
                  <label
                    key={value}
                    className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-4 text-sm shadow-hairline has-[:checked]:bg-well has-[:checked]:font-medium has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 sm:min-w-32"
                  >
                    <input
                      type="radio"
                      name="setup-existing-mail"
                      value={value}
                      checked={answer === value}
                      className="accent-primary"
                      onChange={() => setAnswer(value)}
                    />
                    {t(label)}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {elsewhere ? (
            <SetupNote role="status">{t('setup.found.moveOnDomains', { domain })}</SetupNote>
          ) : capability === 'send_receive' ? (
            <section className="space-y-1">
              <h2 className="text-sm font-medium">{t('setup.found.nextTitle')}</h2>
              <p className="text-sm text-text-muted">
                {t(ownDNS ? 'setup.found.nextOwnDNS' : 'setup.found.nextManaged', { domain })}
              </p>
            </section>
          ) : null}
        </>
      )}
      {error ? (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      ) : null}
    </StepScreen>
  );
}
