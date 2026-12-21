import {
  emptyDesign,
  type DesignBlock,
  type DesignSettings,
  type TemplateDesign,
} from '@/features/mailbox/utils/template-design';
import { BRAND_MARK } from '@/features/mailbox/utils/template-gallery/blocks';
import {
  DEFAULT_BRAND_ACCENT,
  validAccent,
  validLogoUrl,
  type TemplateBrand,
} from '@/features/mailbox/utils/template-gallery/template-brand';
import type {
  TemplateContent,
  TemplateEntry,
} from '@/features/mailbox/utils/template-gallery/types';
import { parseTemplate } from '@/features/mailbox/utils/template-render';

/** One line of text that cannot open or close a placeholder. */
function plainLine(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Co}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/\{(?=\{)/gu, '{ ')
    .replace(/\}(?=\})/gu, '} ')
    .trim();
}

/** A line for block text, where asterisks and `[label](url)` would be formatting. */
function literalText(value: string): string {
  return plainLine(value).replaceAll('*', '\u2217').replaceAll('](', '] (');
}

export interface BrandedTemplate {
  subject: string;
  design: TemplateDesign;
}

/** The template with the team's name, logo, button color, and, for broadcasts, its address. */
export function applyBrand(
  entry: TemplateEntry,
  content: TemplateContent,
  brand: TemplateBrand
): BrandedTemplate {
  const name = literalText(brand.name);
  const address = literalText(brand.address);
  const fill = (value: string) => value.replaceAll(BRAND_MARK, () => name);

  const blocks: DesignBlock[] = [];
  if (validLogoUrl(brand.logoUrl.trim())) {
    blocks.push({
      id: 'brand',
      type: 'image',
      src: brand.logoUrl.trim(),
      alt: plainLine(brand.name),
      href: '',
      width: 25,
      align: 'left',
    });
  } else if (name !== '') {
    blocks.push({ id: 'brand', type: 'text', text: `**${name}**`, align: 'left' });
  }
  for (const block of content.blocks) {
    if (block.type === 'button') blocks.push({ ...block, label: fill(block.label) });
    else if ('text' in block) blocks.push({ ...block, text: fill(block.text) });
    else blocks.push({ ...block });
  }
  if (entry.uses.includes('broadcast')) {
    const line = [name, address].filter(Boolean).join(' \u00b7 ');
    if (line !== '') {
      blocks.push(
        { id: 'brand-line', type: 'divider' },
        { id: 'brand-footer', type: 'footer', text: line, align: 'left' }
      );
    }
  }

  const design = emptyDesign(blocks);
  design.settings.accent = validAccent(brand.accent)
    ? brand.accent.toLowerCase()
    : DEFAULT_BRAND_ACCENT;
  return {
    subject: content.subject.replaceAll(BRAND_MARK, () => plainLine(brand.name)).trim(),
    design,
  };
}

/** Colors for the dark preview. Only the preview uses them; the email sent stays as designed. */
export function darkPreviewSettings(settings: DesignSettings): DesignSettings {
  return { ...settings, background: '#18181b', surface: '#27272a', text: '#f4f4f5' };
}

/** One line of a template as its readers see it, with example values and without markup. */
export function sampleLine(source: string, samples: Readonly<Record<string, string>>): string {
  return (parseTemplate(source) ?? [])
    .map(part => (part.kind === 'literal' ? part.text : samples[part.name] || part.fallback || ''))
    .join('')
    .replaceAll('**', '')
    .trim();
}

/** The name, or the name with the first free number from 2 when the team already uses it. */
export function freeTemplateName(
  name: string,
  taken: readonly string[],
  maxLength: number
): string {
  const used = new Set(taken.map(item => item.trim().toLowerCase()));
  if (!used.has(name.trim().toLowerCase())) return name;
  // "Welcome 2" goes on to "Welcome 3", while a name that only ends in a number keeps it.
  const numbered = name.trim().replace(/ \d+$/u, '');
  const base = used.has(numbered.toLowerCase()) ? numbered : name.trim();
  for (let number = 2; ; number += 1) {
    const suffix = ` ${number}`;
    const candidate = `${Array.from(base)
      .slice(0, maxLength - suffix.length)
      .join('')}${suffix}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
