'use client';

import { ArrowUpRight, Package } from 'lucide-react';
import { useMemo } from 'react';

import { extractPackageTracking } from '@/features/mailbox/utils/package-tracking';
import { useT } from '@/i18n';

/**
 * A tracking link for shipping notices: the carrier and tracking number, lifted out of the body,
 * and one click to the tracking page in a new tab. Renders nothing when the mail names no parcel.
 * Loaded lazily.
 */
export default function PackageTrackingChip({
  subject,
  text,
  html,
}: {
  subject: string | null | undefined;
  text: string | null | undefined;
  html: string | null | undefined;
}) {
  const t = useT('mailbox');
  const parcel = useMemo(() => extractPackageTracking(subject, text, html), [subject, text, html]);
  if (!parcel) return null;
  return (
    <div data-package-tracking="" className="animate-fade flex flex-wrap items-center gap-x-4 gap-y-1">
      <a
        href={parcel.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-3 text-[13px] font-medium text-brand underline-offset-4 hover:underline focus-ring"
      >
        <Package className="size-4 shrink-0" aria-hidden="true" />
        {t('message.trackPackage')}
        <ArrowUpRight className="-ml-1.5 size-3.5" aria-hidden="true" />
      </a>
      {parcel.number ? (
        <span className="text-xs text-text-muted">
          {parcel.carrier ? `${parcel.carrier} · ` : null}
          <span className="font-mono text-text-subtle select-all">{parcel.number}</span>
        </span>
      ) : null}
    </div>
  );
}
