import { beforeAll, describe, expect, it } from 'vitest';

import {
  MAIL_BROADCAST_CONTACT_VARIABLES,
  MAIL_SUBJECT_MAX_LENGTH,
  MAIL_TEMPLATE_NAME_MAX_LENGTH,
  MAIL_TEMPLATE_VALUE_MAX_LENGTH,
} from '@/features/mailbox/schemas';
import {
  blockIssues,
  readDesign,
  renderDesignHtml,
  renderDesignText,
} from '@/features/mailbox/utils/template-design';
import { applyBrand } from '@/features/mailbox/utils/template-gallery/apply-brand';
import {
  libraryCategories,
  libraryTemplates,
  loadLibraryContent,
  templateCatalog,
} from '@/features/mailbox/utils/template-gallery/catalog';
import { defaultBrand } from '@/features/mailbox/utils/template-gallery/template-brand';
import type { LibraryContent } from '@/features/mailbox/utils/template-gallery/types';
import {
  renderTemplate,
  templateFallbacks,
  templateVariables,
} from '@/features/mailbox/utils/template-render';
import { locales, type Locale } from '@/i18n/locales';

const cases = templateCatalog.flatMap(entry =>
  locales.map(locale => ({ entry, locale, title: `${entry.slug} in ${locale}` }))
);

describe('template library catalogue', () => {
  let content: LibraryContent;
  beforeAll(async () => {
    content = await loadLibraryContent();
  });

  const sourceOf = (entry: (typeof templateCatalog)[number], locale: Locale) => {
    const { subject, design } = applyBrand(
      entry,
      content[locale][entry.slug],
      defaultBrand('Acme')
    );
    return { subject, design, html: renderDesignHtml(design), text: renderDesignText(design) };
  };

  it('holds 16 templates, each once and in both languages', () => {
    const slugs = templateCatalog.map(entry => entry.slug);
    expect(slugs).toHaveLength(16);
    expect(new Set(slugs).size).toBe(16);
    for (const locale of locales) {
      expect(Object.keys(content[locale]).sort()).toEqual([...slugs].sort());
      expect(new Set(slugs.map(slug => content[locale][slug].name)).size).toBe(16);
    }
  });

  it('offers the standard templates and hides the categories of the transactional ones', () => {
    expect(libraryTemplates).toHaveLength(9);
    expect(libraryCategories).toEqual(['product', 'notice', 'reply']);
  });

  it.each(cases)('$title renders whole with its example values', ({ entry, locale }) => {
    const { name, samples } = content[locale][entry.slug];
    const { design, ...source } = sourceOf(entry, locale);
    expect(Array.from(name).length).toBeLessThanOrEqual(MAIL_TEMPLATE_NAME_MAX_LENGTH);
    expect(Array.from(source.subject).length).toBeLessThanOrEqual(MAIL_SUBJECT_MAX_LENGTH);
    // The editor must read the design back as it was written.
    expect(readDesign(JSON.parse(JSON.stringify(design)))).toEqual(design);
    expect(design.blocks.flatMap(blockIssues)).toEqual([]);

    const rendered = renderTemplate(source, samples);
    expect(rendered?.missing).toEqual([]);
    for (const part of [rendered?.subject, rendered?.html, rendered?.text]) {
      expect(part).not.toBe('');
      expect(part).not.toMatch(/\{\{|\}\}|\[\[|\]\]|\*\*/u);
    }
  });

  it.each(cases)('$title names and explains exactly the variables it uses', ({ entry, locale }) => {
    const { samples, prompts } = content[locale][entry.slug];
    const variables = templateVariables(sourceOf(entry, locale));
    expect(Object.keys(samples).sort()).toEqual(variables);
    expect(Object.keys(prompts).sort()).toEqual(variables);
    for (const value of Object.values(samples)) {
      expect(value).not.toBe('');
      expect(value.length).toBeLessThanOrEqual(MAIL_TEMPLATE_VALUE_MAX_LENGTH);
      // Examples never point at a real site or person.
      if (/https?:|@/u.test(value)) {
        expect(value).toMatch(/^(?:https:\/\/example\.com\/|[a-z]+@example\.com$)/u);
      }
    }
  });

  it('uses the same variables in both languages', () => {
    for (const entry of templateCatalog) {
      expect(templateVariables(sourceOf(entry, 'zh-Hans'))).toEqual(
        templateVariables(sourceOf(entry, 'en-US'))
      );
    }
  });

  it.each(cases)('$title declares what the API requires of its kind', ({ entry, locale }) => {
    const fallbacks = templateFallbacks(sourceOf(entry, locale)) ?? [];
    if (entry.kind === 'standard') {
      expect(entry.definitions).toBeUndefined();
      const greeting = fallbacks.find(field => field.name === 'first_name');
      // A contact without a name must still get a letter that reads well.
      expect(greeting?.fallback).toBeTruthy();
      return;
    }
    const definitions = entry.definitions ?? {};
    expect(Object.keys(definitions).sort()).toEqual(fallbacks.map(field => field.name));
    for (const { name, fallback } of fallbacks) {
      const rule = definitions[name]!;
      if (rule.secret) expect(rule.required).toBe(true);
      // Required means no use has a default; optional means every use has one.
      expect({ name, hasFallback: fallback !== null }).toEqual({
        name,
        hasFallback: !rule.required,
      });
    }
  });

  it('leaves the unsubscribe link of broadcasts to Zmail', () => {
    for (const entry of templateCatalog.filter(item => item.uses.includes('broadcast'))) {
      for (const locale of locales) {
        const variables = templateVariables(sourceOf(entry, locale)) ?? [];
        const automatic = variables.filter(name =>
          (MAIL_BROADCAST_CONTACT_VARIABLES as readonly string[]).includes(name)
        );
        expect(automatic).toEqual(['first_name']);
      }
    }
  });
});
