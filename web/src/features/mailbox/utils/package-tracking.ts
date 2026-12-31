/**
 * Finds the parcel in a shipping notice, so the reader can track it in one click instead of
 * copying a number out of the body. A sender's own "Track" link wins; otherwise a tracking number
 * in a known carrier format links to that carrier's tracking page.
 */

import { TRACKING_HINT_RE } from '@/features/mailbox/utils/tracking-hint';

export interface PackageTracking {
  /** Carrier name when known from the number, e.g. "UPS". */
  carrier: string | null;
  /** The tracking number, when one was found in the text. */
  number: string | null;
  url: string;
}

const enc = encodeURIComponent;

const CARRIERS: ReadonlyArray<{
  carrier: string;
  re: RegExp;
  needs?: RegExp;
  url: (n: string) => string;
}> = [
  {
    carrier: 'UPS',
    re: /\b1Z[0-9A-Z]{16}\b/u,
    url: n => `https://www.ups.com/track?tracknum=${enc(n)}`,
  },
  {
    carrier: 'USPS',
    re: /\b9[2-5]\d{20}\b/u,
    url: n => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${enc(n)}`,
  },
  {
    carrier: 'SF Express',
    re: /\bSF\d{12,13}\b/u,
    url: n => `https://t.17track.net/en#nums=${enc(n)}`,
  },
  {
    carrier: 'FedEx',
    re: /\b(?:\d{12}|\d{15})\b/u,
    needs: /fedex/iu,
    url: n => `https://www.fedex.com/fedextrack/?trknbr=${enc(n)}`,
  },
  {
    carrier: 'DHL',
    re: /\b\d{10}\b/u,
    needs: /\bdhl\b/iu,
    url: n => `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${enc(n)}`,
  },
];

// Link text a sender uses for its own tracking page: "Track", or \u67e5\u770b\u7269\u6d41 /
// \u8ffd\u8e2a in Chinese.
const TRACK_TEXT_RE = /\btrack\b|\u67e5\u770b\u7269\u6d41|\u8ffd\u8e2a/iu;

function htmlText(html: string): { text: string; link: string | null } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const anchor = [...doc.querySelectorAll('a[href]')].find(a =>
    TRACK_TEXT_RE.test(a.textContent ?? '')
  );
  const href = anchor?.getAttribute('href')?.trim() ?? '';
  // Join text nodes with spaces, so "...784" and a following "Track" link stay apart.
  const parts: string[] = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    parts.push(node.textContent ?? '');
  }
  return { text: parts.join(' '), link: /^https:/iu.test(href) ? href : null };
}

/** The parcel a shipping notice is about, or null when it names none. */
export function extractPackageTracking(
  subject: string | null | undefined,
  text: string | null | undefined,
  html: string | null | undefined
): PackageTracking | null {
  let body = `${subject ?? ''}\n${text ?? ''}`;
  let senderLink: string | null = null;
  if (html && typeof DOMParser !== 'undefined') {
    const parsed = htmlText(html);
    body += `\n${parsed.text}`;
    senderLink = parsed.link;
  }
  if (!TRACKING_HINT_RE.test(body)) return null;
  for (const carrier of CARRIERS) {
    if (carrier.needs && !carrier.needs.test(body)) continue;
    const number = carrier.re.exec(body)?.[0];
    if (number) {
      return { carrier: carrier.carrier, number, url: senderLink ?? carrier.url(number) };
    }
  }
  return senderLink ? { carrier: null, number: null, url: senderLink } : null;
}
