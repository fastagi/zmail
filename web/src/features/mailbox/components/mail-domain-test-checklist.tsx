'use client';

import { Disclosure } from '@/features/mailbox/components/admin/parts';
import type { MailDomainCapability } from '@/features/mailbox/types';
import { useT } from '@/i18n';

/**
 * What to try once a domain verifies. It only suggests: Zmail sends nothing by itself, and a
 * send-only domain has nothing to receive, so only the outbound step applies there.
 */
export function MailDomainTestChecklist({
  domain,
  capability,
}: {
  domain: string;
  capability: MailDomainCapability;
}) {
  const t = useT('mailbox');
  const name = { domain };
  const receives = capability === 'send_receive';
  const steps = receives
    ? [
        { key: 'same', text: t('domain.testSameDomain', name) },
        { key: 'outbound', text: t('domain.testOutbound', name) },
        { key: 'inbound', text: t('domain.testInbound', name) },
        { key: 'reply', text: t('domain.testReply') },
      ]
    : [{ key: 'outbound', text: t('domain.testOutbound', name) }];

  return (
    <Disclosure summary={t('domain.testTitle')} className="border-b-0">
      <p className="text-[13px] text-text-muted">
        {receives ? t('domain.testDescription') : t('domain.testSendOnly')}
      </p>
      <ol aria-label={t('domain.testTitle')} className="mt-2">
        {steps.map((step, index) => (
          <li
            key={step.key}
            data-test-step={step.key}
            className="flex gap-3 border-t border-dashed border-border-main py-2 text-sm"
          >
            <span className="label-mono pt-0.5 text-text-muted" aria-hidden="true">
              0{index + 1}
            </span>
            <span>{step.text}</span>
          </li>
        ))}
      </ol>
    </Disclosure>
  );
}
