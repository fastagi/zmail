'use client';

import { ArrowUpRight, MailMinus } from 'lucide-react';
import { useMemo } from 'react';

import { extractUnsubscribeLink } from '@/features/mailbox/utils/unsubscribe-link';
import { useT } from '@/i18n';

/**
 * A quiet line for newsletter mail: it is from a list, and one click leaves it (the sender's own
 * page, in a new tab). Renders nothing when the mail has no unsubscribe link. Loaded lazily.
 */
export default function UnsubscribeChip({
  text,
  html,
}: {
  text: string | null | undefined;
  html: string | null | undefined;
}) {
  const t = useT('mailbox');
  const href = useMemo(() => extractUnsubscribeLink(text, html), [text, html]);
  if (!href) return null;
  return (
    <p data-unsubscribe="" className="animate-fade flex items-center gap-3 text-[13px] text-text-muted">
      <MailMinus className="size-4 shrink-0" aria-hidden="true" />
      <span>{t('message.listMail')}</span>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-0.5 rounded-sm font-medium text-text-main underline-offset-4 hover:underline focus-ring"
      >
        {t('message.unsubscribe')}
        <ArrowUpRight className="size-3" aria-hidden="true" />
      </a>
    </p>
  );
}
