'use client';

import { plainDnsText } from '@/features/mailbox/utils/dns-handoff';
import { mxService } from '@/features/mailbox/utils/mx-services';
import { useT } from '@/i18n';

/** Names the service behind MX hosts: its brand, else its first host, else "your current service". */
export function useServiceName(): (hosts: readonly string[]) => string {
  const t = useT('mailbox');
  return hosts => {
    const known = mxService(hosts);
    if (known) return t(`setup.service.${known}`);
    return plainDnsText(hosts[0] ?? '') || t('setup.service.unknown');
  };
}
