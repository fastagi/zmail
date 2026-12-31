import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MailTemplates } from '@/features/mailbox/components/mail-templates';
import * as catalog from '@/features/mailbox/utils/template-gallery/catalog';
import { messages } from '@/i18n/modules';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const state = vi.hoisted(() => ({
  organizations: { data: undefined as unknown, isPending: false, error: null },
  templates: { data: [] as unknown[], isPending: false, error: null },
  save: { isPending: false, mutateAsync: vi.fn() },
}));

vi.mock('sonner', () => ({ toast }));
vi.mock('next/navigation', async () => (await import('./address-navigation')).navigation);
vi.mock('@/features/auth/store/auth-store', () => ({
  useCurrentUser: () => ({ email: 'ann@example.com' }),
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useOrganizations: () => state.organizations,
}));
vi.mock('@/features/mailbox/hooks/use-mailbox', () => ({
  useMailboxes: () => ({ data: [], isSuccess: true }),
}));
vi.mock('@/features/mailbox/hooks/use-mail-templates', () => ({
  useMailTemplates: () => state.templates,
  useMailTemplate: () => ({ data: undefined, isPending: true, error: null }),
  useSaveMailTemplate: () => state.save,
  useDeleteMailTemplate: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useSendMailTemplateTest: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

const page = '/console/mail-templates';

describe('template library', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    toast.success.mockReset();
    toast.error.mockReset();
    state.save.mutateAsync.mockReset();
    state.templates.data = [];
    window.localStorage.clear();
    inTeam(1, 'Acme');
    window.history.pushState(null, '', `${page}?org=1&view=gallery`);
  });

  it('opens from an empty team and Back returns to the list', async () => {
    window.history.replaceState(null, '', `${page}?org=1`);
    renderPage();
    expect(screen.getByText('No templates yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Browse templates' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Template library' })
    ).toBeInTheDocument();
    expect(window.location.search).toBe('?org=1&view=gallery');
    window.history.back();
    expect(await screen.findByText('No templates yet')).toBeInTheDocument();
  });

  it('filters by category in the address', async () => {
    renderPage();
    expect(await screen.findByText('16 templates')).toBeInTheDocument();
    const categories = screen.getByRole('group', { name: 'Category' });
    fireEvent.click(within(categories).getByRole('button', { name: 'Account' }));
    expect(await screen.findByText('4 templates')).toBeInTheDocument();
    fireEvent.click(within(categories).getByRole('button', { name: 'Billing' }));
    expect(await screen.findByText('3 templates')).toBeInTheDocument();
    fireEvent.click(within(categories).getByRole('button', { name: 'Replies' }));
    expect(await screen.findByText('3 templates')).toHaveAttribute('role', 'status');
    expect(window.location.search).toBe('?org=1&view=gallery&category=reply');
    expect(within(categories).getByRole('button', { name: 'Replies' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('searches both languages and clears the filters', async () => {
    renderPage();
    await screen.findByText('16 templates');
    const search = screen.getByRole('searchbox', { name: 'Search the library' });
    fireEvent.change(search, { target: { value: '面试' } });
    expect(screen.getByText('1 template')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Preview Interview invitation' })
    ).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'nothing like it' } });
    expect(screen.getByText('No templates match.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('16 templates')).toBeInTheDocument();
  });

  it('keeps the template language apart from the interface language', async () => {
    window.history.replaceState(null, '', `${page}?org=1&view=gallery&lang=zh-Hans`);
    renderPage();
    expect(await screen.findByRole('button', { name: 'Preview 新功能上线' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Template library' })).toBeInTheDocument();
  });

  it('previews with example values, for a phone, and in the dark', async () => {
    await openPreview('Product update');
    const dialog = screen.getByRole('dialog', { name: 'Product update' });
    expect(window.location.search).toContain('template=product-update');
    expect(within(dialog).getByText('New in Acme: CSV export')).toBeInTheDocument();
    expect(within(dialog).getByText(/Sending ads\?/u)).toBeInTheDocument();
    const frame = () => within(dialog).getByTitle('Template preview').getAttribute('srcdoc') ?? '';
    expect(frame()).toContain('CSV export is here');
    expect(frame()).not.toContain('#27272a');

    expect(within(dialog).getByTestId('template-frame')).toHaveStyle({ width: '600px' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Phone' }));
    expect(within(dialog).getByTestId('template-frame')).toHaveStyle({ width: '375px' });
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Dark preview' }));
    expect(frame()).toContain('#27272a');
    expect(within(dialog).getByText(/An approximation/u)).toBeInTheDocument();
  });

  it('moves with the arrow keys and gives the focus back to the card', async () => {
    const card = await openPreview('Sign-up code');
    const dialog = screen.getByRole('dialog', { name: 'Sign-up code' });
    expect(within(dialog).getByRole('button', { name: 'Previous template' })).toBeDisabled();
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(screen.getByRole('dialog', { name: 'Sign-up code' })).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(await screen.findByRole('dialog', { name: 'Password reset' })).toBeInTheDocument();
    expect(window.location.search).toContain('template=password-reset');

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.search).toBe('?org=1&view=gallery');
    await waitFor(() => expect(card).toHaveFocus());
  });

  it('says an unknown template is not in the library', async () => {
    window.history.replaceState(null, '', `${page}?org=1&view=gallery&template=no-such-template`);
    renderPage();
    expect(await screen.findByText('This template is not in the library.')).toBeInTheDocument();
    expect(await screen.findByText('16 templates')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('takes a transactional template to the developer page', async () => {
    window.history.replaceState(null, '', `${page}?org=1&view=gallery&lang=zh-Hans`);
    await openPreview('注册验证码');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Needs a verified domain/u)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Use template' })).toBeNull();
    expect(within(dialog).getByRole('link', { name: 'Use with the API' })).toHaveAttribute(
      'href',
      '/console/developers?org=1&tab=templates&starter=signup-code&lang=zh-Hans'
    );
  });

  it('says where a reply template is at hand', async () => {
    await openPreview('Quote follow-up');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/\bReply$/u)).toBeInTheDocument();
    expect(within(dialog).getByText(/choose Reply, then Saved replies/u)).toBeInTheDocument();
  });

  it('tells a member without developer access whom to ask', async () => {
    inTeam(1, 'Acme', {
      role: 'member',
      features: {
        broadcasts: true,
        contacts: true,
        templates: true,
        api_keys: true,
        mail_clients: true,
        developer: false,
      },
    });
    await openPreview('Payment receipt');
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText('Ask an admin or a developer on your team to add this one.')
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('link', { name: 'Use with the API' })).toBeNull();
  });

  it('opens again after the library could not load', async () => {
    const load = vi
      .spyOn(catalog, 'loadLibraryContent')
      .mockRejectedValueOnce(new Error('offline'));
    renderPage();
    expect(await screen.findByText(/Could not open the library/u)).toBeInTheDocument();
    load.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('16 templates')).toBeInTheDocument();
  });

  it('checks the brand, keeps it for this team only, and shows it in every template', async () => {
    const view = renderPage();
    await screen.findByText('16 templates');
    fireEvent.click(screen.getByRole('button', { name: 'Set up brand' }));
    const dialog = screen.getByRole('dialog', { name: 'Your brand' });
    const type = (label: string, value: string) =>
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    expect(within(dialog).getByLabelText('Brand name')).toHaveValue('Acme');

    type('Brand name', ' ');
    type('Logo address (optional)', 'http://example.com/logo.png');
    type('Button color', 'blue');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save brand' }));
    expect(within(dialog).getByText('Enter a brand name.')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Use an address that starts with https://')
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Use a color such as #2563eb.')).toBeInTheDocument();
    expect(window.localStorage.getItem('zmail.templateBrand.1')).toBeNull();

    type('Brand name', 'Atlas');
    type('Logo address (optional)', 'https://example.com/logo.png');
    type('Button color', '#0f766e');
    type('Company address (optional)', '12 Sample Street');
    fireEvent.blur(within(dialog).getByLabelText('Logo address (optional)'));
    // A logo that does not load is worth a word, but it does not stop the save.
    fireEvent.error(dialog.querySelector('img')!);
    expect(within(dialog).getByText(/This image did not load/u)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save brand' }));
    expect(toast.success).toHaveBeenCalledWith('Brand saved');
    expect(screen.getByRole('button', { name: 'Edit brand' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Preview Welcome' }));
    const frame = (await screen.findByTitle('Template preview')).getAttribute('srcdoc') ?? '';
    expect(frame).toContain('img-src data: https:;');
    expect(frame).toContain('src="https://example.com/logo.png"');
    expect(frame).toContain('12 Sample Street');

    view.unmount();
    inTeam(2, 'Other team');
    window.history.pushState(null, '', `${page}?org=2&view=gallery`);
    renderPage();
    expect(await screen.findByRole('button', { name: 'Set up brand' })).toBeInTheDocument();
    expect(screen.queryByText('Atlas')).toBeNull();
  });

  it('uses a brand the browser cannot keep until the page closes', async () => {
    const kept = window.localStorage;
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('full');
      },
    });
    renderPage();
    await screen.findByText('16 templates');
    fireEvent.click(screen.getByRole('button', { name: 'Set up brand' }));
    fireEvent.change(screen.getByLabelText('Brand name'), { target: { value: 'Atlas' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save brand' }));
    expect(toast.error).toHaveBeenCalledWith(
      'Your browser could not save this. It will be used until you close this page.'
    );
    expect(screen.getByRole('button', { name: 'Edit brand' })).toBeInTheDocument();
    vi.stubGlobal('localStorage', kept);
  });

  it('starts an unsaved copy under a free name and gives it up without a trace', async () => {
    state.templates.data = [
      {
        id: 4,
        name: 'Product update',
        subject: '',
        variables: [],
        updated_at: '2026-11-16T10:00:00Z',
      },
    ];
    await openPreview('Product update');
    fireEvent.click(screen.getByRole('button', { name: 'Use template' }));

    expect(await screen.findByLabelText('Name')).toHaveValue('Product update 2');
    expect(screen.getByLabelText('Subject')).toHaveValue('New in Acme: {{feature}}');
    expect(
      screen.getByText('Started from \u201cProduct update\u201d. Nothing is saved yet.')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('feature')).toHaveValue('CSV export');
    expect(window.location.search).toBe('?org=1');

    fireEvent.click(screen.getByRole('button', { name: 'Back to templates' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByRole('button', { name: 'Edit Product update' })).toBeInTheDocument();
    expect(state.save.mutateAsync).not.toHaveBeenCalled();
  });
});

function inTeam(id: number, name: string, overrides: Record<string, unknown> = {}) {
  const at = '2026-11-16T10:00:00Z';
  state.organizations.data = {
    items: [
      { id, name, slug: 'team', role: 'owner', created_at: at, updated_at: at, ...overrides },
    ],
  };
}

async function openPreview(name: string): Promise<HTMLElement> {
  renderPage();
  const card = await screen.findByRole('button', { name: `Preview ${name}` });
  card.focus();
  fireEvent.click(card);
  await screen.findByRole('dialog', { name });
  return card;
}

function renderPage() {
  return render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      <MailTemplates />
    </NextIntlClientProvider>
  );
}
