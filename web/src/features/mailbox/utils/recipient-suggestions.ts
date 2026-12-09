import type { QueryClient } from '@tanstack/react-query';

import { mailboxKeys } from '@/features/mailbox/hooks/mailbox-keys';

export interface RecipientSuggestion {
  address: string;
  name: string;
}

interface Tally extends RecipientSuggestion {
  score: number;
}

// Automated senders nobody writes back to.
const AUTOMATED_RE =
  /^(?:no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?)(?:[+.-]|@)/iu;
const ADDRESS_RE = /<([^<>\s]+@[^<>\s]+)>|([^\s<>",;]+@[^\s<>",;]+)/u;

function addressOf(raw: string): string | null {
  const match = ADDRESS_RE.exec(raw);
  const address = (match?.[1] ?? match?.[2] ?? '').trim().toLowerCase();
  return address === '' ? null : address;
}

function isMessage(value: object): value is {
  direction: string;
  from: { address: string; name: string };
  to: string[];
  cc: string[];
  mailbox_address?: string;
} {
  const record = value as Record<string, unknown>;
  return (
    typeof record.direction === 'string' &&
    typeof record.from === 'object' &&
    record.from !== null &&
    Array.isArray(record.to) &&
    Array.isArray(record.cc)
  );
}

/**
 * People this viewer corresponds with, read from mail lists already in the query cache (no request):
 * senders of received mail, and recipients of sent mail, which count double. Most frequent first;
 * the organization's own mailboxes and automated senders are left out.
 */
export function collectCorrespondents(
  queryClient: QueryClient,
  organizationId: number,
  ownAddresses: Iterable<string> = []
): RecipientSuggestion[] {
  const own = new Set([...ownAddresses].map(address => address.toLowerCase()));
  const tallies = new Map<string, Tally>();
  const count = (raw: string, name: string, weight: number) => {
    const address = addressOf(raw);
    if (address === null || own.has(address) || AUTOMATED_RE.test(address)) return;
    const tally = tallies.get(address) ?? { address, name: '', score: 0 };
    tally.score += weight;
    if (tally.name === '' && name.trim() !== '') tally.name = name.trim();
    tallies.set(address, tally);
  };

  const visit = (value: unknown, depth: number) => {
    if (depth > 5 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (isMessage(value)) {
      if (value.mailbox_address) own.add(value.mailbox_address.toLowerCase());
      if (value.direction === 'inbound') {
        count(value.from.address, value.from.name, 1);
      } else {
        own.add(value.from.address.toLowerCase());
        for (const raw of [...value.to, ...value.cc]) count(raw, '', 2);
      }
      return;
    }
    for (const nested of Object.values(value)) visit(nested, depth + 1);
  };

  for (const [, data] of queryClient.getQueriesData({
    queryKey: mailboxKeys.organization(organizationId),
  })) {
    visit(data, 0);
  }
  // Own addresses learned late (a mailbox seen after its first message) are dropped here.
  return [...tallies.values()]
    .filter(tally => !own.has(tally.address))
    .sort((a, b) => b.score - a.score || a.address.localeCompare(b.address))
    .map(({ address, name }) => ({ address, name }));
}

/** Correspondents whose address or a word of their name starts with what was typed. */
export function matchCorrespondents(
  correspondents: readonly RecipientSuggestion[],
  query: string,
  taken: readonly string[] = [],
  limit = 5
): RecipientSuggestion[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [];
  const used = new Set(taken.map(raw => addressOf(raw) ?? raw.toLowerCase()));
  const matches: RecipientSuggestion[] = [];
  for (const person of correspondents) {
    if (used.has(person.address)) continue;
    const words = [person.address, ...person.name.toLowerCase().split(/\s+/u)];
    const local = person.address.split('@')[0] ?? '';
    if (
      words.some(word => word.startsWith(needle)) ||
      local.split(/[._-]/u).some(part => part.startsWith(needle))
    ) {
      matches.push(person);
      if (matches.length === limit) break;
    }
  }
  return matches;
}
