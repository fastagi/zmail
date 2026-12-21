'use client';

import { useMemo } from 'react';

import { sanitizeMailHtml } from '@/features/mailbox/utils/sanitize-mail-html';
import { cn } from '@/utils';

/**
 * Blocks every network load inside the message frame. The frame's empty `sandbox` already stops
 * scripts and gives the content an opaque origin; this also stops remote images and stylesheets,
 * so opening a message tells the sender nothing.
 */
const framePolicy = (imageSources: string) =>
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imageSources}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;

/**
 * The only place sender HTML is rendered. Sender HTML is untrusted: it is sanitized to strip
 * `<meta http-equiv="refresh">`, scripts, and unsafe tags/attributes, and then placed inside a
 * sandbox with an opaque origin and no scripts, so it can never act as this application or read
 * its cookies. The sandbox only lets a link open a new tab outside it (the sanitizer gives every
 * link `target="_blank"`), so a click leaves the mail instead of loading the page in the frame.
 * The frame has a fixed height that follows the window (70% of it, at most 40rem) and scrolls
 * inside: fitting it to the content would need the sandbox loosened (decided 2026-11-20).
 */
export function MailHtmlFrame({
  html,
  title,
  allowRemoteImages = false,
  className,
}: {
  html: string;
  title: string;
  /**
   * Loads `https:` images. Only for previews of the team's own templates, whose image addresses
   * the team wrote; never for mail someone sent, where an image reports that it was opened.
   */
  allowRemoteImages?: boolean;
  className?: string;
}) {
  const safeHtml = useMemo(() => sanitizeMailHtml(html), [html]);
  return (
    <iframe
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      srcDoc={framePolicy(allowRemoteImages ? 'data: https:' : 'data:') + safeHtml}
      title={title}
      referrerPolicy="no-referrer"
      className={cn('animate-fade h-[min(70vh,40rem)] w-full bg-white dark:rounded-lg', className)}
    />
  );
}
