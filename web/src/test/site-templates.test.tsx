import { render, screen, within } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import TemplatesPage from '@/app/(site)/templates/page';
import TemplatePage, { generateMetadata } from '@/app/(site)/templates/[slug]/page';
import sitemap from '@/app/sitemap';
import { opensInTeam, pickOrganization } from '@/features/organization/utils/active-organization';
import type { Organization } from '@/features/organization/types';
import { messages } from '@/i18n/modules';

vi.mock('next-intl/server', () => ({ getLocale: async () => 'en-US' }));
vi.mock('@/i18n/server', () => ({
  getT: async (namespace: 'site' | 'mailbox') =>
    createTranslator({ locale: 'en-US', messages, namespace }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

describe('public templates page', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists every built-in template and filters by a category in the address', async () => {
    const all = render(await TemplatesPage({ searchParams: Promise.resolve({}) }));
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(16);
    expect(screen.getByRole('link', { name: /^Payment receipt/u })).toHaveAttribute(
      'href',
      '/templates/payment-receipt'
    );
    expect(screen.getByRole('link', { name: 'Open an issue on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/fastagi/zmail/issues'
    );
    all.unmount();

    render(await TemplatesPage({ searchParams: Promise.resolve({ category: 'billing' }) }));
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'Billing' })).toHaveAttribute('aria-current', 'true');
  });

  it('previews one template and leads to it in the console library', async () => {
    render(await TemplatePage(params('welcome')));
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome' })).toBeInTheDocument();
    const frame = screen.getByTitle('Email preview');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame.getAttribute('srcdoc')).toContain('Hi Ann');
    expect(frame.getAttribute('srcdoc')).not.toMatch(/\{\{|\[\[/u);
    expect(screen.getByRole('link', { name: 'Use template' })).toHaveAttribute(
      'href',
      '/console/mail-templates?view=gallery&template=welcome&lang=en-US'
    );
    await expect(generateMetadata(params('welcome'))).resolves.toMatchObject({ title: 'Welcome' });
    await expect(TemplatePage(params('no-such-template'))).rejects.toThrow('not found');
  });

  it('is in the sitemap with each template', () => {
    const paths = sitemap().map(item => new URL(item.url).pathname);
    expect(paths).toContain('/templates');
    expect(paths.filter(path => path.startsWith('/templates/'))).toHaveLength(16);
  });

  it('opens the library in a team when the last space was the personal one', () => {
    const items = [
      { id: 1, kind: 'personal' },
      { id: 2, kind: 'team' },
    ] as Organization[];
    expect(pickOrganization(items, 1, opensInTeam('/console/mail-templates'))?.id).toBe(2);
    expect(pickOrganization(items, 1, opensInTeam('/console/mailboxes'))?.id).toBe(1);
  });
});
