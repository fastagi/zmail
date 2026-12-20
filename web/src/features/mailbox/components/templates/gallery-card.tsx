'use client';

import { useId } from 'react';

import type { TemplateBrand } from '@/features/mailbox/utils/template-gallery/template-brand';
import { applyBrand, sampleLine } from '@/features/mailbox/utils/template-gallery/apply-brand';
import type {
  TemplateContent,
  TemplateEntry,
  TemplateUse,
} from '@/features/mailbox/utils/template-gallery/types';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const backdrops = [
  'bg-info-subtle',
  'bg-highlight-subtle',
  'bg-success-subtle',
  'bg-warning-subtle',
] as const;

export const usageKey = {
  broadcast: 'templates.gallery.useBroadcast',
  api: 'templates.gallery.useApi',
} as const;

/** The uses to name on screen. Replies from the inbox are left out until that menu exists. */
export function shownUses(uses: readonly TemplateUse[]): (keyof typeof usageKey)[] {
  return uses.filter(use => use !== 'reply');
}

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
  const { subject, design } = applyBrand(entry, content, brand);
  const heading = design.blocks.find(block => block.type === 'heading');
  const hasButton = design.blocks.some(block => block.type === 'button');

  return (
    <button
      type="button"
      aria-label={t('templates.gallery.preview', { name: content.name })}
      aria-describedby={purposeId}
      className="flex h-full w-full flex-col overflow-hidden rounded-2xl border border-divider text-left transition-colors hover:bg-row-hover focus-ring"
      onClick={event => onOpen(event.currentTarget)}
    >
      <span
        aria-hidden="true"
        className={cn('block w-full px-7 pt-4', backdrops[index % backdrops.length])}
      >
        <span className="block h-20 space-y-2 overflow-hidden rounded-t-lg bg-bg-surface px-4 pt-3">
          <span className="block truncate text-[11px] text-text-muted">{brand.name}</span>
          <span className="block truncate text-[13px] font-semibold text-text-main">
            {sampleLine(heading?.type === 'heading' ? heading.text : subject, content.samples)}
          </span>
          <span
            className={cn('block h-2 w-14 rounded-full', !hasButton && 'bg-tray-strong')}
            style={hasButton ? { backgroundColor: design.settings.accent } : undefined}
          />
        </span>
      </span>
      <span className="block w-full space-y-1 px-4 py-3">
        {/* The uses go under the name when both do not fit, so the name is never cut. */}
        <span className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 text-sm font-medium break-words text-text-main">
            {content.name}
          </span>
          <span className="text-xs text-text-muted">
            {shownUses(entry.uses)
              .map(use => t(usageKey[use]))
              .join(' \u00b7 ')}
          </span>
        </span>
        <span id={purposeId} className="block text-xs text-text-muted">
          {content.purpose}
        </span>
      </span>
    </button>
  );
}
