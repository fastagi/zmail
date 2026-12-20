'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import type { MailDomainRecord } from '@/features/mailbox/types';
import { isEditedRecord, plainDnsText, recordHost } from '@/features/mailbox/utils/dns-handoff';
import { useT } from '@/i18n';

import { CopyTextButton } from './copy-text-button';

/** What a record does, in the words of someone who has never seen one. */
function purposeKey(record: MailDomainRecord) {
  const type = record.type.toUpperCase();
  const content = record.content.toLowerCase();
  if (record.purpose === 'verification') return 'setup.records.purposeOwnership' as const;
  if (record.purpose === 'dmarc') return 'setup.records.purposeDmarc' as const;
  if (record.purpose === 'receiving' && type === 'MX') {
    return 'setup.records.purposeReceiving' as const;
  }
  if (record.name.includes('._domainkey')) return 'setup.records.purposeDkim' as const;
  if (record.name.includes('-bounce.') || type === 'MX') {
    return 'setup.records.purposeBounce' as const;
  }
  return content.startsWith('v=spf1')
    ? ('setup.records.purposeSpf' as const)
    : ('setup.records.purposeBounce' as const);
}

const statusKey = {
  ok: 'setup.records.statusOk',
  missing: 'setup.records.statusMissing',
  conflict: 'setup.records.statusConflict',
} as const;

// Missing is the normal state while DNS spreads, so it never looks like an error.
const statusVariant = { ok: 'success', missing: 'secondary', conflict: 'warning' } as const;

/** One DNS record as a card, with a copy button on every value a person has to type. */
function RecordCard({ record }: { record: MailDomainRecord }) {
  const t = useT('mailbox');
  const host = recordHost(record);
  const found = record.status === 'conflict' && record.found ? plainDnsText(record.found) : null;
  return (
    <li
      data-record-status={record.status}
      className="space-y-3 rounded-2xl p-4 shadow-hairline sm:px-[18px]"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 text-sm font-medium">{t(purposeKey(record))}</h3>
        <Badge variant={statusVariant[record.status]} className="shrink-0">
          {t(statusKey[record.status])}
        </Badge>
      </div>
      <dl className="grid gap-3 text-[13px] sm:grid-cols-[4rem_minmax(0,1fr)_minmax(0,2fr)] sm:gap-x-5">
        <Field label={t('setup.records.type')} value={record.type} />
        <Field
          label={t('setup.records.host')}
          value={host}
          copyLabel={t('setup.records.copyHost', { value: host })}
          note={host === record.name ? null : t('setup.records.fullName', { name: record.name })}
        />
        <div className="min-w-0 space-y-3">
          {found ? <Field label={t('setup.check.now')} value={found} /> : null}
          {record.content === '' ? null : (
            <Field
              label={t(found ? 'setup.check.should' : 'setup.records.value')}
              value={record.content}
              copyLabel={t('setup.records.copyValue', { name: record.name })}
              note={
                found && isEditedRecord(record)
                  ? t('setup.records.spfEdit')
                  : found && record.type.toUpperCase() === 'MX'
                    ? t('setup.records.mxReplace')
                    : null
              }
            />
          )}
          {record.priority === undefined ? null : (
            <Field label={t('setup.records.priority')} value={String(record.priority)} />
          )}
        </div>
      </dl>
    </li>
  );
}

function Field({
  label,
  value,
  copyLabel,
  note,
}: {
  label: string;
  value: string;
  copyLabel?: string;
  note?: string | null;
}) {
  const t = useT('mailbox');
  return (
    <div className="min-w-0">
      <dt className="text-text-muted">{label}</dt>
      <dd className="mt-0.5 flex items-center gap-2 max-sm:justify-between">
        <span className="min-w-0 font-mono text-xs break-all">{value}</span>
        {copyLabel ? (
          <CopyTextButton
            value={value}
            text={t('setup.records.copy')}
            copiedText={t('setup.records.copied')}
            label={copyLabel}
          />
        ) : null}
      </dd>
      {note ? <dd className="mt-0.5 text-xs break-all text-text-muted">{note}</dd> : null}
    </div>
  );
}

/** The records still to do; the ones that are in place fold into one line. */
export function RecordCards({ records }: { records: readonly MailDomainRecord[] }) {
  const t = useT('mailbox');
  const [open, setOpen] = useState(false);
  const left = records.filter(record => record.status !== 'ok');
  const found = records.filter(record => record.status === 'ok');
  return (
    <div className="space-y-2.5">
      {left.length > 0 ? (
        <ul className="space-y-2.5">
          {left.map(record => (
            <RecordCard key={recordKey(record)} record={record} />
          ))}
        </ul>
      ) : null}
      {found.length > 0 ? (
        <>
          <div className="flex items-center justify-between gap-3 text-sm">
            <p className="flex items-center gap-2">
              <Check className="size-4 text-success" aria-hidden="true" />
              {left.length === 0
                ? t('setup.records.allFound')
                : t('setup.records.foundCount', { count: found.length })}
            </p>
            <button
              type="button"
              aria-expanded={open}
              className="min-h-8 rounded-md px-1 underline underline-offset-4 focus-ring"
              onClick={() => setOpen(value => !value)}
            >
              {t(open ? 'setup.records.hide' : 'setup.records.show')}
            </button>
          </div>
          {open ? (
            <ul className="space-y-2.5">
              {found.map(record => (
                <RecordCard key={recordKey(record)} record={record} />
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

const recordKey = (record: MailDomainRecord) =>
  `${record.purpose}-${record.type}-${record.name}-${record.content}`;
