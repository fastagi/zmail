/**
 * Finds the video-meeting link in an invitation, so the reader can join from the top of the
 * message instead of hunting for the link in the body. Only `https:` links to a known meeting
 * service count, and only their join paths, so a vendor's marketing link is not mistaken for one.
 */

export interface MeetingLink {
  /** Display name of the service, e.g. "Zoom". */
  provider: string;
  url: string;
}

const PROVIDERS: ReadonlyArray<{ provider: string; re: RegExp }> = [
  { provider: 'Zoom', re: /^https:\/\/(?:[\w-]+\.)?zoom\.us\/(?:j|my|w)\/[\w.?=&%-]+/iu },
  { provider: 'Google Meet', re: /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}\b/iu },
  {
    provider: 'Microsoft Teams',
    re: /^https:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\//iu,
  },
  { provider: 'Webex', re: /^https:\/\/[\w-]+\.webex\.com\/(?:meet|join|[\w-]+\/j\.php)/iu },
  { provider: 'Tencent Meeting', re: /^https:\/\/meeting\.tencent\.com\/dm\/\w+/iu },
  { provider: 'Feishu', re: /^https:\/\/vc\.feishu\.cn\/j\/\d+/iu },
];

const PLAIN_URL_RE = /https:\/\/[^\s<>()"'\]]+/giu;

function match(href: string | null | undefined): MeetingLink | null {
  const url = href?.trim().replace(/[.,;:!?]+$/u, '');
  if (!url) return null;
  const found = PROVIDERS.find(p => p.re.test(url));
  return found ? { provider: found.provider, url } : null;
}

/** The first video-meeting link in a message, or null when it has none. */
export function extractMeetingLink(
  text: string | null | undefined,
  html: string | null | undefined
): MeetingLink | null {
  if (html && typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const anchor of doc.querySelectorAll('a[href]')) {
      const found = match(anchor.getAttribute('href'));
      if (found) return found;
    }
  }
  for (const url of text?.matchAll(PLAIN_URL_RE) ?? []) {
    const found = match(url[0]);
    if (found) return found;
  }
  return null;
}
