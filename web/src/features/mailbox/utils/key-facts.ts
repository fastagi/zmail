/**
 * Pulls the facts a reader looks for first out of a message: what it costs and when it is due.
 * Text only, no AI call. An amount needs a currency (`$4,821.00`, `¥ 300`, `1,200 元`); a due
 * date needs a word that sets one ("due", "deadline", "by", "截止", …) right before a date-like
 * phrase. At most two amounts and one due date, in the order they appear.
 */

import { KEY_FACTS_HINT_RE } from '@/features/mailbox/utils/key-facts-hint';

export interface KeyFacts {
  amounts: string[];
  due: string | null;
}

const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?`;
const AMOUNT_RE = new RegExp(
  String.raw`(?:US\$|[$€£¥￥]|\b(?:USD|EUR|GBP|RMB|CNY)\s?)\s?(?:${NUMBER})(?![\d.,]*\d)|(?<![\w.,])(?:${NUMBER})\s?(?:元|美元|欧元|\b(?:USD|EUR|GBP|RMB|CNY)\b)`,
  'gu'
);

const MONTHS =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const WEEKDAYS =
  'mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?';
const DATE = String.raw`(?:(?:${WEEKDAYS}),?\s+)?(?:(?:${MONTHS})\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}(?:st|nd|rd|th)?\s+(?:${MONTHS})(?:\s+\d{4})?|\d{4}-\d{2}-\d{2}|(?:${WEEKDAYS})\b|tomorrow|today|end of (?:the )?(?:day|week|month))|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号](?:[前之]前?)?|(?:本|下)?(?:周|星期)[一二三四五六日天]|明天|今天|月底|本周内?`;
const DUE_RE = new RegExp(
  String.raw`\b(?:due(?:\s+(?:date|on|by))?|deadline|by|before|no later than|expires?(?:\s+on)?|until)\b[:\s]+(?<date>${DATE})|(?:截止(?:日期|时间)?|最晚|到期|请于|请在|须于)[:：\s]*(?<zh>${DATE})`,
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
