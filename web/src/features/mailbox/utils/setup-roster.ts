import { normalizeLocalPart } from '@/features/mailbox/schemas';
import { isOnDomain, type PastedRosterRow } from '@/features/mailbox/utils/roster-csv';

export type RosterIssue = 'missingEmail' | 'unreachable' | 'badAddress' | 'duplicate';

const emailPattern = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/u;

/** What the person at the keyboard can fix before the API looks at the list; null is fine. */
export function rosterIssues(
  rows: readonly PastedRosterRow[],
  domain: string
): (RosterIssue | null)[] {
  const emails = new Set<string>();
  const addresses = new Set<string>();
  return rows.map(row => {
    const email = row.email.trim().toLowerCase();
    const local = normalizeLocalPart(row.mailbox, { sharedDomain: false });
    const repeated = emails.has(email) || (local.ok && addresses.has(local.value));
    if (email !== '') emails.add(email);
    if (local.ok) addresses.add(local.value);
    if (!emailPattern.test(email)) return 'missingEmail';
    if (isOnDomain(email, domain)) return 'unreachable';
    if (!local.ok) return 'badAddress';
    return repeated ? 'duplicate' : null;
  });
}

/** The shared addresses to create: the ticked ones and the typed ones, once each. */
export function sharedNames(
  ticked: readonly string[],
  typed: string,
  taken: ReadonlySet<string>
): { names: string[]; invalid: string | null } {
  const names = new Set<string>();
  for (const raw of [...ticked, ...typed.split(/[\s,，;；]+/u)]) {
    if (raw === '') continue;
    const local = normalizeLocalPart(raw.replace(/@.*$/u, ''), { sharedDomain: false });
    if (!local.ok) return { names: [], invalid: raw };
    if (!taken.has(local.value)) names.add(local.value);
  }
  return { names: [...names], invalid: null };
}
