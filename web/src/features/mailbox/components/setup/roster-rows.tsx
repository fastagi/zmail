'use client';

import { Input } from '@/components/ui/input';
import { needsAttention, rowNote } from '@/features/mailbox/components/admin/roster-import-helpers';
import { StatusDot } from '@/features/mailbox/components/admin/parts';
import { isSettled } from '@/features/mailbox/hooks/use-setup-mailboxes';
import type { MemberImportRowResult } from '@/features/mailbox/types';
import type { PastedRosterRow } from '@/features/mailbox/utils/roster-csv';
import type { RosterIssue } from '@/features/mailbox/utils/setup-roster';
import { useT } from '@/i18n';

export type RosterEdit = Partial<Pick<PastedRosterRow, 'name' | 'email' | 'mailbox'>>;

const issueKey = {
  missingEmail: 'setup.mailboxes.missingEmail',
  unreachable: 'setup.mailboxes.unreachable',
  badAddress: 'setup.mailboxes.badAddress',
  duplicate: 'setup.mailboxes.duplicate',
} as const satisfies Record<RosterIssue, string>;

const columns = '@xl:grid @xl:grid-cols-[1fr_1.4fr_1.4fr_6.5rem] @xl:items-center @xl:gap-3';

/** The people on the pasted list: a table's columns where they fit, else a card each. */
export function RosterRows({
  rows,
  issues,
  results,
  domain,
  disabled,
  onEdit,
}: {
  rows: readonly PastedRosterRow[];
  issues: readonly (RosterIssue | null)[];
  results: Readonly<Record<string, MemberImportRowResult>>;
  domain: string;
  disabled: boolean;
  onEdit: (key: string, edit: RosterEdit) => void;
}) {
  const t = useT('mailbox');
  return (
    <div className="@container">
      <div
        aria-hidden="true"
        className={`hidden border-b border-border-main pb-2 label-mono text-text-muted ${columns}`}
      >
        <span>{t('setup.mailboxes.name')}</span>
        <span>{t('setup.mailboxes.contact')}</span>
        <span>{t('setup.mailboxes.address')}</span>
        <span />
      </div>
      <ul
        aria-label={t('setup.mailboxes.listTitle')}
        className="divide-y divide-dashed divide-border-main"
      >
        {rows.map((row, index) => {
          const result = results[row.key];
          const issue = issues[index] ?? null;
          const settled = isSettled(result);
          const refused = issue === null && result !== undefined && needsAttention(result);
          const note = issue
            ? t(issueKey[issue])
            : result && (refused || settled)
              ? rowNote(t, result)
              : null;
          const noteId = `setup-roster-note-${index}`;
          const field = {
            disabled: disabled || settled,
            spellCheck: false,
            autoComplete: 'off',
            'aria-describedby': note ? noteId : undefined,
          };
          const person = { row: index + 1 };
          return (
            <li key={row.key} className={`space-y-2 py-3 @xl:space-y-0 @xl:py-2 ${columns}`}>
              <Input
                {...field}
                className="h-9 w-full"
                aria-label={t('setup.mailboxes.rowName', person)}
                placeholder={t('setup.mailboxes.name')}
                value={row.name}
                onChange={event => onEdit(row.key, { name: event.target.value })}
              />
              <Input
                {...field}
                className="h-9 w-full"
                inputMode="email"
                autoCapitalize="none"
                aria-label={t('setup.mailboxes.rowContact', person)}
                aria-invalid={issue === 'missingEmail' || issue === 'unreachable'}
                value={row.email}
                onChange={event => onEdit(row.key, { email: event.target.value })}
              />
              <div className="flex min-w-0 items-center gap-1 text-sm">
                <Input
                  {...field}
                  className="h-9 min-w-20 flex-1"
                  autoCapitalize="none"
                  aria-label={t('setup.mailboxes.rowAddress', { ...person, domain })}
                  aria-invalid={issue === 'badAddress' || refused}
                  value={row.mailbox}
                  onChange={event => onEdit(row.key, { mailbox: event.target.value })}
                />
                <span className="max-w-[50%] truncate text-text-muted">@{domain}</span>
              </div>
              <div>
                <RowState result={result} settled={settled} fix={issue !== null || refused} />
              </div>
              {note ? (
                <p id={noteId} className="text-[13px] text-text-muted @xl:col-span-4">
                  {note}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RowState({
  result,
  settled,
  fix,
}: {
  result: MemberImportRowResult | undefined;
  settled: boolean;
  fix: boolean;
}) {
  const t = useT('mailbox');
  if (fix) return <StatusDot tone="bad">{t('setup.mailboxes.stateFix')}</StatusDot>;
  if (!result) return <StatusDot tone="quiet">{t('setup.mailboxes.stateUnchecked')}</StatusDot>;
  if (result.status === 'skipped') {
    return <StatusDot tone="quiet">{t('setup.mailboxes.stateSkipped')}</StatusDot>;
  }
  return (
    <StatusDot tone="good">
      {t(settled ? 'setup.mailboxes.stateDone' : 'setup.mailboxes.stateNew')}
    </StatusDot>
  );
}
