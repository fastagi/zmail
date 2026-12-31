'use client';

import { useEffect, useState } from 'react';

import { useInboxMessages, useInboxTimezone } from '@/features/mailbox/hooks/use-inbox';
import type { InboxItem } from '@/features/mailbox/types';
import { isOutsideMail } from '@/features/mailbox/utils/setup-step';

const HINT_AFTER_MS = 60_000;
const STOP_AFTER_MS = 5 * 60_000;

/**
 * Waits for mail from outside the domain in one mailbox. Only what comes in after the watch began
 * counts: an old message proves nothing about today. The list is read every five seconds, for five
 * minutes at a time.
 */
export function useArrivalWatch(organizationId: number, mailboxId: number, domain: string) {
  const { zone, ready } = useInboxTimezone();
  const [round, setRound] = useState(0);
  const [phase, setPhase] = useState<'fresh' | 'slow' | 'stopped'>('fresh');
  const [baseline, setBaseline] = useState<number | null>(null);
  const [arrived, setArrived] = useState<InboxItem | null>(null);
  const watching = arrived === null && phase !== 'stopped';
  const inbox = useInboxMessages(
    organizationId,
    { view: 'all', tz: zone, mailboxId },
    { enabled: ready && watching }
  );
  const items = inbox.data?.pages[0]?.items;

  // The first answer read in this watch marks where "new" starts; a cached one may be older still.
  if (items && baseline === null && inbox.isFetchedAfterMount) {
    setBaseline(items.reduce((newest, item) => Math.max(newest, item.id), 0));
  }
  if (items && baseline !== null && arrived === null) {
    const ids = new Set([mailboxId]);
    const match = items.find(item => item.id > baseline && isOutsideMail(item, domain, ids));
    if (match) setArrived(match);
  }

  useEffect(() => {
    if (arrived !== null) return undefined;
    const hint = window.setTimeout(() => setPhase('slow'), HINT_AFTER_MS);
    const stop = window.setTimeout(() => setPhase('stopped'), STOP_AFTER_MS);
    return () => {
      window.clearTimeout(hint);
      window.clearTimeout(stop);
    };
  }, [arrived, round]);

  return {
    arrived,
    phase,
    error: inbox.error,
    waitMore: () => {
      setPhase('fresh');
      setRound(value => value + 1);
    },
  };
}
