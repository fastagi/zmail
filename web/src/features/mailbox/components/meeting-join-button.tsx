'use client';

import { ArrowUpRight, Video } from 'lucide-react';
import { useMemo } from 'react';

import { extractMeetingLink } from '@/features/mailbox/utils/meeting-link';
import { useT } from '@/i18n';

/**
 * A join button for meeting invitations: the meeting link, lifted out of the body to the top of
 * the message and opened in a new tab. Renders nothing when the mail has no meeting link. Loaded
 * lazily.
 */
export default function MeetingJoinButton({
  text,
  html,
}: {
  text: string | null | undefined;
  html: string | null | undefined;
}) {
  const t = useT('mailbox');
  const link = useMemo(() => extractMeetingLink(text, html), [text, html]);
  if (!link) return null;
  return (
    <a
      data-meeting-link=""
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="animate-fade inline-flex items-center gap-2 rounded-lg bg-brand-subtle px-3 py-2 text-sm font-medium text-brand hover:bg-brand-subtle/70 focus-ring"
    >
      <Video className="size-4 shrink-0" aria-hidden="true" />
      {t('message.joinMeeting', { provider: link.provider })}
      <ArrowUpRight className="size-3.5" aria-hidden="true" />
    </a>
  );
}
