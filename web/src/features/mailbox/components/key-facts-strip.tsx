'use client';

import { Banknote, CalendarClock } from 'lucide-react';
import { useMemo } from 'react';

import { extractKeyFacts } from '@/features/mailbox/utils/key-facts';
import { useT } from '@/i18n';

/** The body's text: the plain part, or the HTML's text nodes joined with spaces. */
function bodyText(text: string | null | undefined, html: string | null | undefined): string {
  if (text?.trim()) return text;
  if (!html || typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('style,script,head,title').forEach(node => node.remove());
  const parts: string[] = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '');
  return parts.join(' ');
}

function Fact({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <li className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-bg-surface py-1 pr-3 pl-2 text-sm">
      <span aria-hidden="true" className="text-primary">
        {icon}
      </span>
      <span className="text-text-muted">{label}</span>
      <span className="font-semibold text-text-main tabular-nums">{value}</span>
    </li>
  );
}

/**
 * What the message costs and when it is due, as chips above the body, so the reader gets the
 * point before reading it. Renders nothing when the mail has neither. Loaded lazily by the reader.
 */
export default function KeyFactsStrip({
  subject,
  text,
  html,
}: {
  subject: string;
  text: string | null | undefined;
  html: string | null | undefined;
}) {
  const t = useT('mailbox');
  const facts = useMemo(
    () => extractKeyFacts(subject, bodyText(text, html)),
    [subject, text, html]
  );
  if (!facts) return null;
  return (
    <ul
      aria-label={t('message.factsLabel')}
      data-key-facts=""
      className="animate-fade flex flex-wrap gap-2"
    >
      {facts.due ? (
        <Fact
          icon={<CalendarClock className="size-3.5" />}
          label={t('message.factsDue')}
          value={facts.due}
        />
      ) : null}
      {facts.amounts.map(amount => (
        <Fact
          key={amount}
          icon={<Banknote className="size-3.5" />}
          label={t('message.factsAmount')}
          value={amount}
        />
      ))}
    </ul>
  );
}
