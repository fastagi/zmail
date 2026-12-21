'use client';

import { useInboxMessages, useInboxTimezone } from '@/features/mailbox/hooks/use-inbox';
import type { InboxItem } from '@/features/mailbox/types';

const noItems: InboxItem[] = [];

/**
 * The newest mail that arrived in and left the mailboxes the caller reads, which is what shows
 * that a domain works. `settled` is true once both lists answered or failed.
 */
export function useMailProof(organizationId: number, enabled: boolean) {
  const { zone, ready } = useInboxTimezone();
  const active = enabled && ready;
  const inbound = useInboxMessages(organizationId, { view: 'all', tz: zone }, { enabled: active });
  const outbound = useInboxMessages(
    organizationId,
    { view: 'sent', tz: zone },
    { enabled: active }
  );
  return {
    inbound: inbound.data?.pages[0]?.items ?? noItems,
    outbound: outbound.data?.pages[0]?.items ?? noItems,
    settled: !enabled || (ready && !inbound.isPending && !outbound.isPending),
  };
}
