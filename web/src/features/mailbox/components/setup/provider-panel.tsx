'use client';

import { useId, useState } from 'react';
import { ExternalLink } from 'lucide-react';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { useMailDomainPreview } from '@/features/mailbox/hooks/use-mail-domains';
import type { MailDomain } from '@/features/mailbox/types';
import {
  DNS_PROVIDERS,
  type DnsProviderGuide,
  type DnsProviderKey,
  dnsProviderGuide,
  isKnownDnsProvider,
} from '@/features/mailbox/utils/dns-provider-guides';
import { useT } from '@/i18n';

/**
 * Which DNS host the domain uses: what its name servers say, until the reader picks another. A
 * failed or slow lookup only means the generic guide, never an error.
 */
export function useDnsProvider(domain: MailDomain) {
  const preview = useMailDomainPreview(useMailOrganizationId(), domain.name);
  const detected = preview.data?.detected_dns_provider;
  const [picked, setPicked] = useState<DnsProviderKey | null>(null);
  const key = picked ?? (isKnownDnsProvider(detected) ? detected : 'other');
  return {
    guide: dnsProviderGuide(key),
    // What the hint says: found from DNS, chosen by the reader, or not known at all.
    source:
      key === detected
        ? ('detected' as const)
        : picked
          ? ('picked' as const)
          : ('unknown' as const),
    pick: setPicked,
  };
}

/** The picker and what to watch out for at the chosen host. */
export function ProviderPanel({
  domain,
  guide,
  source,
  onPick,
}: {
  domain: MailDomain;
  guide: DnsProviderGuide;
  source: 'detected' | 'picked' | 'unknown';
  onPick: (key: DnsProviderKey) => void;
}) {
  const t = useT('mailbox');
  const id = useId();
  const provider = t(`setup.provider.names.${guide.key}`);
  return (
    <section className="space-y-3 rounded-2xl p-4 shadow-hairline sm:px-[18px]">
      <div className="space-y-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {t('setup.provider.label', { domain: domain.name })}
        </label>
        <Select value={guide.key} onValueChange={value => onPick(value as DnsProviderKey)}>
          <SelectTrigger id={id} className="w-full sm:w-72" aria-describedby={`${id}-hint`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DNS_PROVIDERS.map(key => (
              <SelectItem key={key} value={key}>
                {t(`setup.provider.names.${key}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id={`${id}-hint`} className="text-xs text-text-muted">
          {t(`setup.provider.${source}`)}
        </p>
      </div>
      <div className="space-y-1.5">
        <h3 className="text-[13px] font-medium">{t('setup.provider.tipsTitle', { provider })}</h3>
        <ul className="list-disc space-y-1 pl-5 text-[13px] leading-5 text-text-muted">
          {guide.tips.map(tip => (
            <li key={tip}>{t(`setup.provider.tips.${tip}`)}</li>
          ))}
        </ul>
        {guide.docsUrl ? (
          <a
            href={guide.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-8 items-center gap-1 text-[13px] underline underline-offset-4 focus-ring"
          >
            {t('setup.provider.docs', { provider })}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </section>
  );
}
