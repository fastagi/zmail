import { applyBrand, sampleLine } from '@/features/mailbox/utils/template-gallery/apply-brand';
import type { TemplateBrand } from '@/features/mailbox/utils/template-gallery/template-brand';
import type {
  TemplateCategory,
  TemplateContent,
  TemplateEntry,
  TemplateUse,
} from '@/features/mailbox/utils/template-gallery/types';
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
  reply: 'templates.gallery.useReply',
} as const satisfies Record<TemplateUse, string>;

export const categoryKey = {
  account: 'templates.gallery.categoryAccount',
  billing: 'templates.gallery.categoryBilling',
  product: 'templates.gallery.categoryProduct',
  notice: 'templates.gallery.categoryNotice',
  reply: 'templates.gallery.categoryReply',
} as const satisfies Record<TemplateCategory, string>;

/**
 * A template drawn with plain elements, for a card in the console or on the public site: a frame
 * per card would be slow. Decorative, so the card names the template itself.
 */
export function TemplateSketch({
  entry,
  content,
  brand,
  index,
}: {
  entry: TemplateEntry;
  content: TemplateContent;
  brand: TemplateBrand;
  index: number;
}) {
  const { subject, design } = applyBrand(entry, content, brand);
  const heading = design.blocks.find(block => block.type === 'heading');
  const hasButton = design.blocks.some(block => block.type === 'button');
  return (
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
  );
}
