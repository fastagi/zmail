'use client';

import { useState } from 'react';

import type { WebhookEndpoint } from '@/features/webhook/types';

/** The event types an endpoint form subscribes to, and whether the member changed them. */
export function useEventTypeSelection(
  endpoint: WebhookEndpoint | null,
  eventTypes: readonly string[]
) {
  // null means the user has not chosen yet: a new endpoint then subscribes to every event type,
  // and an existing endpoint keeps exactly the subscriptions it has.
  const [chosen, setChosen] = useState<readonly string[] | null>(endpoint?.event_types ?? null);
  const selected = chosen ?? eventTypes;
  // A subscription the catalog no longer lists stays visible so saving cannot drop it silently.
  const listed = [...eventTypes, ...selected.filter(eventType => !eventTypes.includes(eventType))];
  const toggle = (eventType: string, checked: boolean) =>
    setChosen(
      checked
        ? listed.filter(candidate => candidate === eventType || selected.includes(candidate))
        : selected.filter(candidate => candidate !== eventType)
    );
  const initial = endpoint?.event_types ?? eventTypes;
  const changed =
    selected.length !== initial.length || selected.some(eventType => !initial.includes(eventType));
  return { selected, listed, toggle, changed };
}
