'use client';

import { useMemo } from 'react';

import { sanitizeMailHtml } from '@/features/mailbox/utils/sanitize-mail-html';

/**
 * Blocks every network load inside the message frame. The frame's empty `sandbox` already stops
 * scripts and gives the content an opaque origin; this also stops remote images and stylesheets,
 * so opening a message tells the sender nothing.
 */
const frameContentPolicy =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">';

/**
 * The only place sender HTML is rendered. Sender HTML is untrusted: it is sanitized to strip
 * `<meta http-equiv="refresh">`, scripts, and unsafe tags/attributes, and then placed inside an
 * empty sandbox with an opaque origin so it can never act as this application or read its cookies.
 * The frame has a fixed height that follows the window (70% of it, at most 40rem) and scrolls
 * inside: fitting it to the content would need the sandbox loosened (decided 2026-11-20).
 */
export function MailHtmlFrame({ html, title }: { html: string; title: string }) {
  const safeHtml = useMemo(() => sanitizeMailHtml(html), [html]);
  return (
    <iframe
      sandbox=""
      srcDoc={frameContentPolicy + safeHtml}
      title={title}
      referrerPolicy="no-referrer"
      className="animate-fade h-[min(70vh,40rem)] w-full rounded-md border bg-white"
    />
  );
}
