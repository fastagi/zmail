import type { INBOX_DATE_RANGES } from '@/features/mailbox/schemas';

export type SearchDateRange = (typeof INBOX_DATE_RANGES)[number];

export interface ParsedSearchQuery {
  cleanQuery: string;
  unread?: boolean;
  attachments?: boolean;
  dateRange?: SearchDateRange;
}

type DetectedRange = Exclude<SearchDateRange, 'older'>;

const RANGE_WIDTH: Record<DetectedRange, number> = { week: 1, month: 2, year: 3 };

// English phrases stand alone between spaces, so `unreadable` or `emailis:unread` stay keywords.
const word = (body: string) => new RegExp(`(?<=^|\\s)(?:${body})(?=$|\\s)`, 'giu');
// Chinese has no spaces between words; a trailing possessive particle belongs to the phrase.
const han = (body: string) => new RegExp(`(?:${body})\\u7684?`, 'gu');

const UNREAD = [word('unread'), han('\\u672a\\u8bfb')];
const ATTACHMENTS = [
  word('(?:with|has|have|having)\\s+(?:an?\\s+)?(?:attachments?|files?)'),
  han('[\\u6709\\u5e26\\u542b]\\u9644\\u4ef6'),
];
// Each range below lies inside the filter it maps to, so no matching mail is filtered out.
const RANGES: [DetectedRange, RegExp[]][] = [
  [
    'week',
    [
      word('(?:in\\s+the\\s+)?(?:last|past|this)\\s+(?:week|7\\s+days)|today|yesterday'),
      han(
        '\\u672c\\u5468|\\u8fd9\\u5468|\\u6700\\u8fd1\\u4e00\\u5468|(?:\\u6700\\u8fd1|\\u8fd1)7\\u5929|\\u4eca\\u5929|\\u6628\\u5929'
      ),
    ],
  ],
  [
    'month',
    [
      word('(?:in\\s+the\\s+)?(?:last|past|this)\\s+(?:month|30\\s+days)'),
      han(
        '\\u672c\\u6708|\\u8fd9\\u4e2a\\u6708|\\u6700\\u8fd1\\u4e00\\u4e2a\\u6708|(?:\\u6700\\u8fd1|\\u8fd1)30\\u5929'
      ),
    ],
  ],
  [
    'year',
    [
      word('(?:in\\s+the\\s+)?(?:last|past|this)\\s+(?:year|12\\s+months)'),
      han('\\u4eca\\u5e74|\\u6700\\u8fd1\\u4e00\\u5e74'),
    ],
  ],
];
// `from stripe` keeps `stripe`, which the API matches against the sender address.
const FROM = [/(?<=^|\s)from\s+(?=\S)/giu, /\u6765\u81ea/gu];
// Nouns that only name what is searched; dropped once the query reads as a sentence.
const FILLERS = [word('(?:e-?mails?|mails?|messages?)'), /\u7684?\u90ae\u4ef6/gu];

interface Flags {
  detected: boolean;
  unread?: boolean;
  attachments?: boolean;
  dateRange?: SearchDateRange;
}

function strip(text: string, patterns: RegExp[]): [string, boolean] {
  let found = false;
  let rest = text;
  for (const pattern of patterns) {
    rest = rest.replace(pattern, () => {
      found = true;
      return ' ';
    });
  }
  return [rest, found];
}

function widen(current: SearchDateRange | undefined, next: DetectedRange): SearchDateRange {
  if (current === undefined || current === 'older') return next;
  return RANGE_WIDTH[next] > RANGE_WIDTH[current] ? next : current;
}

/** The narrowest range that holds all of `newer_than:3d`; null past a year. */
function newerThan(operator: string): DetectedRange | null {
  const count = Number.parseInt(operator.slice('newer_than:'.length), 10);
  const unit = operator.at(-1);
  const days = count * (unit === 'd' ? 1 : unit === 'm' ? 30 : 365);
  if (days <= 7) return 'week';
  if (days <= 30) return 'month';
  return days <= 365 ? 'year' : null;
}

/** Reads filter phrases and Gmail-style operators out of unquoted text. */
function readFilters(text: string, flags: Flags): string[] {
  let rest = text;
  let found: boolean;
  [rest, found] = strip(rest, UNREAD);
  if (found) flags.unread = true;
  flags.detected ||= found;
  [rest, found] = strip(rest, ATTACHMENTS);
  if (found) flags.attachments = true;
  flags.detected ||= found;
  for (const [range, patterns] of RANGES) {
    [rest, found] = strip(rest, patterns);
    if (found) flags.dateRange = widen(flags.dateRange, range);
    flags.detected ||= found;
  }
  [rest, found] = strip(rest, FROM);
  flags.detected ||= found;

  const remaining: string[] = [];
  for (const token of rest.split(/\s+/u)) {
    const normalized = token.toLowerCase();
    if (token === '') continue;
    if (normalized === 'is:unread') {
      flags.unread = true;
    } else if (normalized === 'has:attachment' || normalized === 'has:attachments') {
      flags.attachments = true;
    } else if (normalized === 'after:7d') {
      flags.dateRange = widen(flags.dateRange, 'week');
    } else if (normalized === 'after:30d') {
      flags.dateRange = widen(flags.dateRange, 'month');
    } else if (/^newer_than:\d{1,4}[dmy]$/u.test(normalized) && newerThan(normalized)) {
      flags.dateRange = widen(flags.dateRange, newerThan(normalized) as DetectedRange);
    } else if (/^(?:from|to|cc|subject):/u.test(normalized)) {
      // The API matches one keyword against all of these, so the name of the field goes; a quoted
      // value follows as its own piece.
      flags.detected = true;
      const value = token.slice(token.indexOf(':') + 1);
      if (value !== '') remaining.push(value);
    } else {
      remaining.push(token);
    }
  }
  return remaining;
}

/**
 * Turns a search box entry into the remaining keyword plus filter flags. The API matches the
 * keyword as one substring, so filter words must not stay in it. It reads Gmail-style operators
 * (`is:unread`, `has:attachment`, `after:7d`, `after:30d`, `newer_than:3d`; `from:`, `to:`, `cc:`,
 * and `subject:` leave their value as the keyword) and plain phrases in English or Chinese
 * ("unread from stripe this week", "with attachments past month"). Text in double quotes is kept
 * as typed.
 */
export function parseSearchOperators(raw: string): ParsedSearchQuery {
  const trimmed = raw.trim();
  if (trimmed === '') return { cleanQuery: '' };

  const flags: Flags = { detected: false };
  const pieces: { text: string; literal: boolean }[] = [];
  const keep = (tokens: string[]) => tokens.forEach(text => pieces.push({ text, literal: false }));
  let cursor = 0;
  for (const match of trimmed.matchAll(/"([^"]*)"/gu)) {
    keep(readFilters(trimmed.slice(cursor, match.index), flags));
    const literal = (match[1] ?? '').trim();
    if (literal !== '') pieces.push({ text: literal, literal: true });
    cursor = match.index + match[0].length;
  }
  keep(readFilters(trimmed.slice(cursor), flags));

  const join = (list: typeof pieces) => list.map(piece => piece.text).join(' ');
  let cleanQuery = join(pieces);
  if (flags.detected) {
    const withoutFillers = pieces
      .map(piece =>
        piece.literal ? piece : { ...piece, text: strip(piece.text, FILLERS)[0].trim() }
      )
      .filter(piece => piece.text !== '');
    if (withoutFillers.length > 0) cleanQuery = join(withoutFillers);
  }

  return {
    cleanQuery,
    ...(flags.unread !== undefined ? { unread: flags.unread } : {}),
    ...(flags.attachments !== undefined ? { attachments: flags.attachments } : {}),
    ...(flags.dateRange !== undefined ? { dateRange: flags.dateRange } : {}),
  };
}
