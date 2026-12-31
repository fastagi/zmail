'use client';

import { useId } from 'react';

import { TemplateSketch, usageKey } from '@/features/mailbox/components/templates/template-sketch';
import type { TemplateBrand } from '@/features/mailbox/utils/template-gallery/template-brand';
import type {
  TemplateContent,
  TemplateEntry,
} from '@/features/mailbox/utils/template-gallery/types';
import { useT } from '@/i18n';

/** One library template: a sketch drawn with plain elements, never a frame per card. */
export function GalleryCard({
  entry,
  content,
  brand,
  index,
  onOpen,
}: {
  entry: TemplateEntry;
  content: TemplateContent;
  brand: TemplateBrand;
  index: number;
  /** Gets the card itself, which takes the focus back when the preview closes. */
  onOpen: (card: HTMLElement) => void;
}) {
  const t = useT('mailbox');
  const purposeId = useId();

  return (
    <button
      type="button"
      aria-label={t('templates.gallery.preview', { name: content.name })}
      aria-describedby={purposeId}
      className="flex h-full w-full flex-col overflow-hidden rounded-lg border border-border-main text-left transition-colors hover:bg-row-hover focus-ring"
      onClick={event => onOpen(event.currentTarget)}
    >
      <TemplateSketch entry={entry} content={content} brand={brand} index={index} />
      <span className="block w-full space-y-1 px-4 py-3">
        {/* The uses go under the name when both do not fit, so the name is never cut. */}
        <span className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 text-sm font-medium break-words text-text-main">
            {content.name}
          </span>
          <span className="label-mono text-text-muted">
            {entry.uses.map(use => t(usageKey[use])).join(' \u00b7 ')}
          </span>
        </span>
        <span id={purposeId} className="block text-xs text-text-muted">
          {content.purpose}
        </span>
      </span>
    </button>
  );
}
