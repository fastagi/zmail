import type { MailDomainRecord } from '@/features/mailbox/types';

/** The longest value shown or sent; a DKIM key is the longest real one. */
const VALUE_MAX = 2_048;
/** Past this, mail programs refuse or cut a `mailto:` link. */
const MAILTO_MAX = 1_900;

/**
 * DNS answers come from outside: control characters, which could forge lines in a text or a mail
 * draft, are dropped and the length is bounded.
 */
export function plainDnsText(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')
    .trim()
    .slice(0, VALUE_MAX);
}

/** The name to type at a DNS host: below the zone where the API says so, else the full one. */
export function recordHost(record: MailDomainRecord): string {
  return record.relative_name === undefined || record.relative_name === ''
    ? record.name
    : record.relative_name;
}

export const isEditedRecord = (record: MailDomainRecord) =>
  record.status === 'conflict' && record.type.toUpperCase() === 'TXT';

export interface HandoffCopy {
  intro: string;
  type: string;
  host: string;
  value: string;
  priority: string;
  current: string;
  changeTo: string;
  editNote: string;
  hostNote: string;
  contact: string;
}

/**
 * The text for the colleague who manages DNS: public DNS facts and who to ask, never a token, an
 * invitation link, or who is on the team.
 */
export function recordsHandoff(records: readonly MailDomainRecord[], copy: HandoffCopy): string {
  const blocks = records
    .filter(record => record.status !== 'ok' && record.content !== '')
    .map((record, index) => {
      const edited = isEditedRecord(record) && record.found;
      return [
        `${index + 1}. ${copy.type}: ${plainDnsText(record.type)}`,
        `   ${copy.host}: ${plainDnsText(recordHost(record))}`,
        ...(edited ? [`   ${copy.current}: ${plainDnsText(record.found ?? '')}`] : []),
        `   ${edited ? copy.changeTo : copy.value}: ${plainDnsText(record.content)}`,
        ...(record.priority === undefined ? [] : [`   ${copy.priority}: ${record.priority}`]),
        ...(edited ? [`   ${copy.editNote}`] : []),
      ].join('\n');
    });
  return joinHandoff([copy.intro, ...blocks, copy.hostNote, copy.contact]);
}

/** The text for the colleague at the registrar: the two name servers to set. */
export function nameServersHandoff(
  servers: readonly string[],
  copy: { intro: string; contact: string }
): string {
  return joinHandoff([copy.intro, servers.map(plainDnsText).join('\n'), copy.contact]);
}

function joinHandoff(parts: string[]): string {
  return `${parts.filter(part => part !== '').join('\n\n')}\n`;
}

/** A draft in the reader's own mail program, or null when the text is too long for a link. */
export function handoffMailto(subject: string, body: string): string | null {
  const href = `mailto:?subject=${encodeURIComponent(plainDnsText(subject))}&body=${encodeURIComponent(body.replace(/\n/gu, '\r\n'))}`;
  return href.length <= MAILTO_MAX ? href : null;
}
