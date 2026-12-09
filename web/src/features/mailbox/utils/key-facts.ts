/**
 * Pulls the facts a reader looks for first out of a message: what it costs and when it is due.
 * Text only, no AI call. An amount needs a currency (`$4,821.00`, `¥ 300`, `1,200 CNY`); a due
 * date needs a word that sets one ("due", "deadline", "by", …) right before a date-like
 * phrase. At most two amounts and one due date, in the order they appear.
 */

import { KEY_FACTS_HINT_RE } from '@/features/mailbox/utils/key-facts-hint';

export interface KeyFacts {
  amounts: string[];
  due: string | null;
}

const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?`;
const AMOUNT_RE = new RegExp(
  String.raw`(?:US\$|[$€£¥\uffe5]|\b(?:USD|EUR|GBP|RMB|CNY)\s?)\s?(?:${NUMBER})(?![\d.,]*\d)|(?<![\w.,])(?:${NUMBER})\s?(?:\u5143|\u7f8e\u5143|\u6b27\u5143|\b(?:USD|EUR|GBP|RMB|CNY)\b)`,
  'gu'
);

const MONTHS =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const WEEKDAYS =
  'mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?';
const DATE = String.raw`(?:(?:${WEEKDAYS}),?\s+)?(?:(?:${MONTHS})\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}(?:st|nd|rd|th)?\s+(?:${MONTHS})(?:\s+\d{4})?|\d{4}-\d{2}-\d{2}|(?:${WEEKDAYS})\b|tomorrow|today|end of (?:the )?(?:day|week|month))|(?:\d{4}\u5e74)?\d{1,2}\u6708\d{1,2}[\u65e5\u53f7](?:[\u524d\u4e4b]\u524d?)?|(?:\u672c|\u4e0b)?(?:\u5468|\u661f\u671f)[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u65e5\u5929]|\u660e\u5929|\u4eca\u5929|\u6708\u5e95|\u672c\u5468\u5185?`;
const DUE_RE = new RegExp(
  String.raw`\b(?:due(?:\s+(?:date|on|by))?|deadline|by|before|no later than|expires?(?:\s+on)?|until)\b[:\s]+(?<date>${DATE})|(?:\u622a\u6b62(?:\u65e5\u671f|\u65f6\u95f4)?|\u6700\u665a|\u5230\u671f|\u8bf7\u4e8e|\u8bf7\u5728|\u987b\u4e8e)[:\uff1a\s]*(?<zh>${DATE})`,
  'iu'
);

/** The amounts and the due date of a message, or null when it has neither. */
export function extractKeyFacts(subject: string, text: string | null | undefined): KeyFacts | null {
  const haystack = `${subject}\n${text ?? ''}`.replace(/\s+/gu, ' ');
  if (!KEY_FACTS_HINT_RE.test(haystack)) return null;

  const amounts: string[] = [];
  for (const match of haystack.matchAll(AMOUNT_RE)) {
    const amount = match[0].trim();
    if (!amounts.includes(amount)) amounts.push(amount);
    if (amounts.length === 2) break;
  }
  const dueMatch = DUE_RE.exec(haystack);
  const due = (dueMatch?.groups?.date ?? dueMatch?.groups?.zh)?.trim() ?? null;
  return amounts.length > 0 || due ? { amounts, due } : null;
}
