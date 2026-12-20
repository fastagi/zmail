import { MEMBER_IMPORT_MAX_ROWS } from '@/features/mailbox/schemas';
import type { MemberImportRowInput } from '@/features/mailbox/types';
import { parseCsv, toCsv } from '@/features/mailbox/utils/csv';

/** The roster columns; each header also has its Simplified Chinese names. */
const rosterHeaders = {
  email: ['email', '\u90ae\u7bb1', '\u767b\u5f55\u90ae\u7bb1', '\u53d7\u9080\u90ae\u7bb1'],
  name: ['name', '\u59d3\u540d', '\u540d\u79f0'],
  role: ['role', '\u89d2\u8272'],
  mailbox: ['mailbox', '\u90ae\u7bb1\u524d\u7f00', '\u4f01\u4e1a\u90ae\u7bb1', '\u90ae\u7bb1\u5730\u5740'],
  developer: ['developer', '\u5f00\u53d1\u8005'],
} as const;

/** Cell values that turn on developer access for a row: yes, true, 1, and the Chinese "yes" and "grant". */
const YES = new Set(['yes', 'y', 'true', '1', '\u662f', '\u5f00\u901a']);

/** The roster template: the header line and two example rows to replace. */
export const ROSTER_IMPORT_TEMPLATE = toCsv([
  ['email', 'name', 'role', 'mailbox', 'developer'],
  ['alice@example.com', 'Alice Wang', 'member', 'alice', 'yes'],
  ['bob@example.com', 'Bob Li', 'admin', '', ''],
]);

export type RosterRowsResult =
  | { ok: true; rows: MemberImportRowInput[] }
  | { ok: false; error: 'empty' | 'missing_columns' | 'too_many_rows' };

/**
 * Reads roster rows from CSV text, or from tab-separated text pasted out of a spreadsheet.
 * Headers match trimmed and ignoring case; other columns are ignored, so a downloaded file of
 * failed rows imports again as it is. Only `email` is required.
 */
export function readRosterRows(text: string): RosterRowsResult {
  const [header, ...data] = parseRoster(text).filter(row => row.some(cell => cell.trim() !== ''));
  if (!header) return { ok: false, error: 'empty' };
  const names = header.map(cell => cell.trim().toLowerCase());
  const columnOf = (key: keyof typeof rosterHeaders) =>
    names.findIndex(name => (rosterHeaders[key] as readonly string[]).includes(name));
  const email = columnOf('email');
  const name = columnOf('name');
  const role = columnOf('role');
  const mailbox = columnOf('mailbox');
  const developer = columnOf('developer');
  if (email < 0) return { ok: false, error: 'missing_columns' };
  if (data.length === 0) return { ok: false, error: 'empty' };
  if (data.length > MEMBER_IMPORT_MAX_ROWS) return { ok: false, error: 'too_many_rows' };
  const cell = (row: string[], index: number) => (index < 0 ? '' : (row[index] ?? '').trim());
  return {
    ok: true,
    rows: data.map(row => ({
      email: cell(row, email),
      name: cell(row, name),
      role: cell(row, role),
      mailbox: cell(row, mailbox),
      ...(YES.has(cell(row, developer).toLowerCase()) ? { developer: true } : {}),
    })),
  };
}

/** Spreadsheets copy cells as tab-separated lines; a file or typed text is CSV. */
function parseRoster(text: string): string[][] {
  const source = text.startsWith('\ufeff') ? text.slice(1) : text;
  const firstLine = source.split(/\r\n|\r|\n/u, 1)[0] ?? '';
  if (firstLine.includes('\t') && !firstLine.includes(',')) {
    return source.split(/\r\n|\r|\n/u).map(line => line.split('\t'));
  }
  return parseCsv(source);
}

/** One person of a pasted list. `key` stays the same while the line does, to hold its edits. */
export interface PastedRosterRow extends MemberImportRowInput {
  key: string;
}

export type PastedRosterResult =
  | { ok: true; rows: PastedRosterRow[] }
  | { ok: false; error: 'empty' | 'too_many_rows' };

/**
 * Reads a pasted list of people, one per line: name, current email, new address, with commas or
 * tabs between. Only the email is needed. A list with a header line is read as the roster file.
 * An address on `domain` is the new address when the line has another one; alone, it stays as the
 * contact for the form to question. Without a new address, the current email's name is used.
 */
export function readPastedRoster(text: string, domain: string): PastedRosterResult {
  const lines = parsePasted(text).filter(row => row.some(cell => cell.trim() !== ''));
  const first = lines[0];
  if (!first) return { ok: false, error: 'empty' };
  const hasHeader = first.some(cell =>
    (rosterHeaders.email as readonly string[]).includes(cell.trim().toLowerCase())
  );
  let people: MemberImportRowInput[];
  if (hasHeader) {
    const read = readRosterRows(text);
    if (!read.ok) return { ok: false, error: read.error === 'too_many_rows' ? read.error : 'empty' };
    people = read.rows;
  } else {
    if (lines.length > MEMBER_IMPORT_MAX_ROWS) return { ok: false, error: 'too_many_rows' };
    people = lines.map(cells => readPerson(cells, domain));
  }
  const seen = new Map<string, number>();
  return {
    ok: true,
    rows: people.map(person => {
      const line = [person.name, person.email, person.mailbox].join('\t');
      const count = seen.get(line) ?? 0;
      seen.set(line, count + 1);
      return {
        ...person,
        mailbox: mailboxName(person.mailbox || person.email, domain),
        key: `${line}\t${count}`,
      };
    }),
  };
}

/** Whether the address is on the domain being set up, where the person cannot read mail yet. */
export function isOnDomain(address: string, domain: string): boolean {
  return address.trim().toLowerCase().endsWith(`@${domain}`);
}

/** The part before @, without a `+tag`; a whole address on another domain is left for the API. */
function mailboxName(value: string, domain: string): string {
  const address = value.trim().toLowerCase();
  if (!address.includes('@')) return address;
  return address.replace(`@${domain}`, '').replace(/@.*$/u, '').replace(/\+.*$/u, '');
}

function readPerson(cells: string[], domain: string): MemberImportRowInput {
  // Mail programs copy people as "Name <address>".
  const parts = cells.flatMap(cell => {
    const match = /^(.*)<([^<>\s]+@[^<>\s]+)>\s*$/u.exec(cell);
    return (match ? [match[1] ?? '', match[2] ?? ''] : [cell]).map(part => part.trim());
  });
  const addresses = parts.flatMap((part, index) => (part.includes('@') ? [index] : []));
  const contact = addresses.find(index => !isOnDomain(parts[index] ?? '', domain)) ?? addresses[0];
  if (contact === undefined) {
    return { email: '', name: parts[0] ?? '', role: '', mailbox: parts[2] ?? '' };
  }
  const own = addresses.find(index => index !== contact && isOnDomain(parts[index] ?? '', domain));
  const after = parts.slice(contact + 1).find(part => part !== '');
  const name = parts.slice(0, contact).find(part => part !== '' && !part.includes('@'));
  return {
    email: parts[contact] ?? '',
    name: name ?? '',
    role: '',
    mailbox: (own === undefined ? after : parts[own]) ?? '',
  };
}

/** Lines of a pasted list may mix tabs and commas, the full-width comma included. */
function parsePasted(text: string): string[][] {
  const source = text.startsWith('\ufeff') ? text.slice(1) : text;
  return source
    .split(/\r\n|\r|\n/u)
    .flatMap(line =>
      line.includes('\t') ? [line.split('\t')] : parseCsv(line.replace(/\uff0c/gu, ','))
    );
}
