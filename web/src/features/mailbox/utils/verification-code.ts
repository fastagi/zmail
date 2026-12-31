/**
 * Finds the one-time code in a sign-in or verification email, so the reader can copy it without
 * hunting through the body. Text only, no AI call: a code needs a nearby word that names it
 * ("code", "OTP", …) and must look like one (4–8 digits, or 6–8 capitals mixed with
 * digits), and anything that looks like a year, an amount, or a phone number is skipped.
 */

import { VERIFICATION_HINT_RE } from '@/features/mailbox/utils/verification-hint';

const KEYWORD_RE = new RegExp(VERIFICATION_HINT_RE.source, 'giu');

// 4–8 digits, optionally split in two by a space or dash ("123 456", "123-456"), or 6–8 capitals
// and digits with at least one of each ("G7K2QX").
const CANDIDATE_RE =
  /(?<![\w$€£¥.,:/-])(\d{3,4}[ -]\d{3,4}|\d{4,8}|(?=[A-Z0-9]{6,8}\b)(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,8})(?![\w%:/-]|[.,]\d|\s?(?:usd|eur|rmb|cny|\u5143|\u7f8e\u5143|%))/gu;

// "Zip code 94107" or "promo code SAVE20" name a code that isn't for signing in.
const OTHER_CODE_RE =
  /(?:zip|postal|post|area|country|promo|promotion|discount|coupon|voucher|referral|gift|error|status|source|tracking|\u90ae\u653f|\u4f18\u60e0|\u6298\u6263|\u5151\u6362)\s*$/iu;

/** How far from the keyword, in characters, a code may sit. */
const WINDOW = 90;

function plainText(html: string): string {
  if (typeof DOMParser === 'undefined') return html.replace(/<[^>]+>/gu, ' ');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('style,script,head,title').forEach(node => node.remove());
  // Text nodes joined with spaces, so "Your code:</p><p>905517" doesn't fuse into one word.
  const parts: string[] = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '');
  return parts.join(' ');
}

function looksLikeYear(digits: string): boolean {
  return digits.length === 4 && /^(?:19|20)\d\d$/u.test(digits);
}

/** Returns the code with any separator removed, or null when the mail has no clear code. */
export function extractVerificationCode(
  subject: string,
  text: string | null | undefined,
  html: string | null | undefined
): string | null {
  const body = text?.trim() ? text : html ? plainText(html) : '';
  const haystack = `${subject}\n${body}`.replace(/\s+/gu, ' ');
  const keywords = [...haystack.matchAll(KEYWORD_RE)]
    .map(match => match.index)
    .filter(at => !OTHER_CODE_RE.test(haystack.slice(Math.max(0, at - 14), at)));
  if (keywords.length === 0) return null;

  let best: { code: string; distance: number } | null = null;
  for (const match of haystack.matchAll(CANDIDATE_RE)) {
    const raw = match[1];
    const code = raw.replace(/[ -]/gu, '');
    if (code.length < 4 || code.length > 8 || looksLikeYear(code)) continue;
    const distance = Math.min(...keywords.map(at => Math.abs(at - match.index)));
    if (distance > WINDOW) continue;
    if (!best || distance < best.distance) best = { code, distance };
  }
  return best?.code ?? null;
}
