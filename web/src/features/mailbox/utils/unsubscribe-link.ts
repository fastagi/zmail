/**
 * Finds the unsubscribe link of a newsletter or mailing-list message in its body, so the reader
 * can leave the list in one click instead of scrolling to the footer. A link counts when its text
 * or its address names unsubscribing; only `https:`, `http:`, and `mailto:` links are used.
 */

import { UNSUBSCRIBE_HINT_RE } from '@/features/mailbox/utils/unsubscribe-hint';

const SAFE_URL_RE = /^(?:https?:|mailto:)/iu;
const PLAIN_URL_RE = /https?:\/\/[^\s<>()"'\]]+/giu;

function safe(href: string | null | undefined): string | null {
  const url = href?.trim();
  return url && SAFE_URL_RE.test(url) ? url : null;
}

/** The unsubscribe address of a message, or null when it has none. */
export function extractUnsubscribeLink(
  text: string | null | undefined,
  html: string | null | undefined
): string | null {
  if (html && typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const anchors = [...doc.querySelectorAll('a[href]')];
    const byText = anchors.find(a => UNSUBSCRIBE_HINT_RE.test(a.textContent ?? ''));
    const byHref = anchors.find(a => UNSUBSCRIBE_HINT_RE.test(a.getAttribute('href') ?? ''));
    const found = safe((byText ?? byHref)?.getAttribute('href'));
    if (found) return found;
  }
  if (!text) return null;
  // Plain text: a URL that names unsubscribing, or the first URL after the word.
  const urls = [...text.matchAll(PLAIN_URL_RE)];
  const named = urls.find(match => UNSUBSCRIBE_HINT_RE.test(match[0]));
  if (named) return safe(named[0]);
  const word = UNSUBSCRIBE_HINT_RE.exec(text);
  if (!word) return null;
  const after = urls.find(match => match.index > word.index && match.index - word.index < 120);
  return safe(after?.[0]);
}
