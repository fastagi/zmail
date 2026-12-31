import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderDesignHtml, renderDesignText } from '@/features/mailbox/utils/template-design';
import {
  applyBrand,
  darkPreviewSettings,
  freeTemplateName,
} from '@/features/mailbox/utils/template-gallery/apply-brand';
import {
  loadLibraryContent,
  templateCatalog,
} from '@/features/mailbox/utils/template-gallery/catalog';
import {
  defaultBrand,
  readTemplateBrand,
  writeTemplateBrand,
  type TemplateBrand,
} from '@/features/mailbox/utils/template-gallery/template-brand';
import type { LibraryContent, TemplateSlug } from '@/features/mailbox/utils/template-gallery/types';
import { templateVariables } from '@/features/mailbox/utils/template-render';

const atlas: TemplateBrand = {
  name: 'Atlas',
  logoUrl: '',
  accent: '#0F766E',
  address: '12 Sample Street, Example City',
};

describe('template library branding', () => {
  let content: LibraryContent;
  beforeAll(async () => {
    content = await loadLibraryContent();
  });

  const branded = (slug: TemplateSlug, change: Partial<TemplateBrand> = {}) => {
    const entry = templateCatalog.find(item => item.slug === slug)!;
    const result = applyBrand(entry, content['en-US'][slug], { ...atlas, ...change });
    return {
      ...result,
      html: renderDesignHtml(result.design),
      text: renderDesignText(result.design),
    };
  };

  it('writes the name, the button color, and the address of a broadcast', () => {
    const welcome = branded('welcome');
    expect(welcome.subject).toBe('Welcome to Atlas');
    expect(welcome.design.blocks[0]).toMatchObject({ type: 'text', text: '**Atlas**' });
    expect(welcome.html).toContain('background:#0f766e');
    expect(welcome.html).toContain('Atlas \u00b7 12 Sample Street, Example City');
    expect(branded('welcome', { address: '' }).design.blocks.at(-1)).toMatchObject({
      type: 'footer',
      text: 'Atlas',
    });
  });

  it('keeps the address out of mail that is not a broadcast', () => {
    expect(branded('support-received').html).not.toContain('Sample Street');
    expect(branded('signup-code').html).not.toContain('Sample Street');
  });

  it('starts with the logo when there is one, described by the name', () => {
    const { design, html } = branded('welcome', { logoUrl: 'https://example.com/logo.png' });
    expect(design.blocks[0]).toMatchObject({ type: 'image', width: 25, alt: 'Atlas' });
    expect(html).toContain('src="https://example.com/logo.png" alt="Atlas"');
  });

  it.each([
    'http://example.com/logo.png',
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    'https://example.com/{{first_name}}.png',
    'https://example.com/"onerror=x',
  ])('shows the name instead of the logo %s', logoUrl => {
    const { design, html } = branded('welcome', { logoUrl });
    expect(design.blocks[0]).toMatchObject({ type: 'text', text: '**Atlas**' });
    expect(html).not.toContain('<img');
  });

  it.each([
    '{{first_name}}',
    '{{{name}}}',
    'A*B*C',
    '[Atlas](https://example.com/phish)',
    'Atlas\r\nBcc: x',
    '<b>Atlas</b>',
    '\u{F0000}0\u{F0001}',
    '$& $1',
  ])('treats the name %j as plain text', name => {
    const plain = branded('interview-invitation');
    const { subject, html, text } = branded('interview-invitation', { name, address: name });
    expect(templateVariables({ subject, html, text })).toEqual(
      templateVariables({ subject: plain.subject, html: plain.html, text: plain.text })
    );
    expect(subject).not.toMatch(/[\r\n]/u);
    expect(html).not.toMatch(/<a |<em>|<b>/u);
    expect(html.match(/<strong>/gu) ?? []).toHaveLength(1);
    expect(text).not.toContain('[[brand]]');
  });

  it('darkens only the preview and keeps the button color', () => {
    const { design } = branded('welcome');
    const before = structuredClone(design);
    const dark = darkPreviewSettings(design.settings);
    expect(design).toEqual(before);
    expect(dark.accent).toBe(design.settings.accent);
    expect(dark.background).not.toBe(design.settings.background);
    expect(dark.surface).not.toBe(design.settings.surface);
    expect(dark.text).not.toBe(design.settings.text);
  });

  it('numbers a name the team already uses, from 2', () => {
    expect(freeTemplateName('Welcome', ['Other'], 100)).toBe('Welcome');
    expect(freeTemplateName('Welcome', ['welcome'], 100)).toBe('Welcome 2');
    expect(freeTemplateName('Welcome', ['Welcome', 'Welcome 2'], 100)).toBe('Welcome 3');
    expect(freeTemplateName('Welcome 2', ['Welcome', 'Welcome 2'], 100)).toBe('Welcome 3');
    expect(freeTemplateName('Plan 2026', ['Plan 2026'], 100)).toBe('Plan 2026 2');
    expect(freeTemplateName('abcdef', ['abcdef'], 6)).toBe('abcd 2');
  });
});

describe('the brand kept in this browser', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('is kept per team', () => {
    expect(writeTemplateBrand(1, atlas)).toBe(true);
    expect(readTemplateBrand(1)).toEqual({ ...atlas, accent: '#0f766e' });
    expect(readTemplateBrand(2)).toBeNull();
    expect(Object.keys(window.localStorage)).toEqual(['zmail.templateBrand.1']);
  });

  it.each([
    ['not JSON', '{'],
    ['another version', JSON.stringify({ version: 2, ...atlas })],
    ['no name', JSON.stringify({ version: 1, ...atlas, name: ' ' })],
    ['a long name', JSON.stringify({ version: 1, ...atlas, name: 'a'.repeat(101) })],
    ['an unsafe logo', JSON.stringify({ version: 1, ...atlas, logoUrl: 'javascript:1' })],
    ['a color that is not one', JSON.stringify({ version: 1, ...atlas, accent: 'red;x:y' })],
    ['an address that is not text', JSON.stringify({ version: 1, ...atlas, address: 3 })],
  ])('counts as not set with %s', (_, stored) => {
    window.localStorage.setItem('zmail.templateBrand.1', stored);
    expect(readTemplateBrand(1)).toBeNull();
  });

  it('says when the browser cannot keep it', () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new Error('full');
      },
    });
    expect(writeTemplateBrand(1, atlas)).toBe(false);
    vi.unstubAllGlobals();
  });

  it('starts from the team name', () => {
    expect(defaultBrand(' Acme ')).toEqual({
      name: 'Acme',
      logoUrl: '',
      accent: '#2563eb',
      address: '',
    });
  });
});
