'use client';

import { useRef, useState } from 'react';

import { useCurrentUser } from '@/features/auth/store/auth-store';
import { DEFAULT_MEMBER_FEATURES } from '@/features/mailbox/components/admin/roster-import-helpers';
import { useSetPendingMailboxMember } from '@/features/mailbox/hooks/use-mailbox-access';
import { useImportMembers } from '@/features/mailbox/hooks/use-mailbox-admin';
import { useCreateMailbox } from '@/features/mailbox/hooks/use-mailbox';
import type { MailboxPermission, MemberImportRowResult } from '@/features/mailbox/types';
import type { PastedRosterRow } from '@/features/mailbox/utils/roster-csv';
import { useOrganizationMembers } from '@/features/organization/hooks/use-organizations';

/** A shared mailbox takes at most this many people when it is created. */
const MEMBERS_MAX = 100;

interface SharedFailure {
  name: string;
  error: unknown;
}

/** Whether a row needs nothing more: invited, created, or already there before. */
export function isSettled(result: MemberImportRowResult | undefined): boolean {
  return (
    result?.status === 'invited' ||
    result?.status === 'created' ||
    (result?.status === 'skipped' && result.skip_reason !== 'mailbox_taken')
  );
}

/**
 * Creates the mailboxes of the setup: people first (each is invited in the same request), then the
 * shared mailboxes, then access to them for those who have not joined yet. Every part keeps what
 * already worked, so running it again does only the rest.
 */
export function useSetupMailboxes(organizationId: number, domain: string) {
  const user = useCurrentUser();
  const members = useOrganizationMembers(organizationId);
  const importMembers = useImportMembers(organizationId);
  const createMailbox = useCreateMailbox(organizationId);
  const grant = useSetPendingMailboxMember(organizationId);
  const [results, setResults] = useState<Record<string, MemberImportRowResult>>({});
  const [failures, setFailures] = useState<SharedFailure[]>([]);
  const [ungranted, setUngranted] = useState(0);
  const [created, setCreated] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // What this visit made, kept apart from rendering: the next run continues from it.
  const made = useRef(new Map<string, number>());
  const invited = useRef(new Set<string>());
  const granted = useRef(new Set<string>());

  const sendRows = async (rows: readonly PastedRosterRow[], dryRun: boolean) => {
    if (rows.length === 0) return true;
    const answer = await importMembers.mutateAsync({
      dryRun,
      domain,
      features: DEFAULT_MEMBER_FEATURES,
      rows: rows.map(({ email, name, role, mailbox, developer }) => ({
        email,
        name,
        role,
        mailbox,
        ...(developer ? { developer } : {}),
      })),
    });
    const next: Record<string, MemberImportRowResult> = {};
    for (const result of answer.rows) {
      const row = rows[result.row - 1];
      if (!row) continue;
      next[row.key] = result;
      if (
        result.status === 'invited' ||
        (result.status === 'skipped' && result.skip_reason === 'already_invited')
      ) {
        invited.current.add(result.email);
      }
    }
    setResults(current => ({ ...current, ...next }));
    return dryRun || rows.every(row => isSettled(next[row.key]));
  };

  const createShared = async (names: readonly string[]) => {
    const team = members.data?.items ?? [];
    // The demo account's id is not a number; there the team's owner manages the mailbox.
    const id = Number(user?.id);
    const me = Number.isInteger(id) ? id : team.find(member => member.role === 'owner')?.user_id;
    const people: { user_id: number; permission: MailboxPermission }[] = [
      ...(me === undefined ? [] : [{ user_id: me, permission: 'manage' as const }]),
      ...team
        .filter(member => member.user_id !== me)
        .map(member => ({ user_id: member.user_id, permission: 'send' as const })),
    ];
    const failed: SharedFailure[] = [];
    for (const name of names) {
      if (made.current.has(name)) continue;
      try {
        const mailbox = await createMailbox.mutateAsync({
          local_part: name,
          domain,
          type: 'shared',
          members: people.slice(0, MEMBERS_MAX),
        });
        made.current.set(name, mailbox.id);
      } catch (error) {
        failed.push({ name, error });
      }
    }
    setCreated([...made.current.keys()]);
    setFailures(failed);
    return failed.length === 0;
  };

  const grantAccess = async () => {
    const people = new Set<string>();
    for (const mailboxId of made.current.values()) {
      for (const email of invited.current) {
        const pair = `${mailboxId} ${email}`;
        if (granted.current.has(pair)) continue;
        try {
          await grant.mutateAsync({ mailboxId, email, permission: 'send' });
          granted.current.add(pair);
        } catch {
          people.add(email);
        }
      }
    }
    setUngranted(people.size);
    return people.size === 0;
  };

  const exclusive = async <Result>(work: () => Promise<Result>): Promise<Result> => {
    setBusy(true);
    try {
      return await work();
    } finally {
      setBusy(false);
    }
  };

  return {
    results,
    /** The shared mailboxes made in this visit. */
    created,
    failures,
    ungranted,
    busy,
    /** The team's members are still loading; a shared mailbox made now would miss them. */
    waiting: members.isPending,
    /** Asks the API about the list without changing anything. */
    check: (rows: readonly PastedRosterRow[]) => exclusive(() => sendRows(rows, true)),
    /** True when everything asked for is there. Throws when the list itself is refused. */
    create: (rows: readonly PastedRosterRow[], shared: readonly string[]) =>
      exclusive(async () => {
        const people = await sendRows(rows, false);
        const mailboxes = await createShared(shared);
        const access = await grantAccess();
        return people && mailboxes && access;
      }),
    retryAccess: () => exclusive(grantAccess),
  };
}
