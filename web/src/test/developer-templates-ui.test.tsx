import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DeveloperConsole } from '@/features/developer';
import type { MailTemplateInput } from '@/features/mailbox/types';
import { templateCatalog } from '@/features/mailbox/utils/template-gallery/catalog';
import { templateFallbacks } from '@/features/mailbox/utils/template-render';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { locales } from '@/i18n/locales';
import { messages } from '@/i18n/modules';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const state = vi.hoisted(() => {
  const query = () => ({
    data: undefined as unknown,
    isPending: false,
    isSuccess: true,
    error: null as unknown,
    refetch: vi.fn(),
  });
  return {
    search: '',
    replace: vi.fn(),
    organizations: query(),
    domains: query(),
    templates: query(),
    template: query(),
    templateKinds: [] as unknown[],
    save: { isPending: false, mutateAsync: vi.fn() },
  };
});

vi.mock('sonner', () => ({ toast }));
// The webhook feature is on, so the console shows all five tabs.
vi.mock('@/config/features', async importOriginal => {
  const original = await importOriginal<typeof import('@/config/features')>();
  return {
    ...original,
    isWebFeatureEnabled: (feature: Parameters<typeof original.isWebFeatureEnabled>[0]) =>
      feature === 'webhook' || original.isWebFeatureEnabled(feature),
  };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: state.replace }),
  usePathname: () => '/console/developers',
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useOrganizations: () => state.organizations,
}));
vi.mock('@/features/mailbox/hooks/use-mailbox', () => ({
  useMailboxDomains: () => state.domains,
}));
vi.mock('@/features/mailbox/hooks/use-mail-templates', () => ({
  useMailTemplates: (_organizationId: number, kind?: string) => {
    state.templateKinds.push(kind);
    return state.templates;
  },
  useMailTemplate: () => state.template,
  useSaveMailTemplate: () => state.save,
}));

// The quick start and the templates tab read the send log and the caller's keys; both stay empty here.
vi.mock('@/features/developer/services/developer-service', () => ({
  developerService: {
    log: vi.fn(async () => ({ items: [], meta: { next_cursor: null, total_24h: 0 } })),
    logEntry: vi.fn(),
    testSend: vi.fn(),
  },
}));
vi.mock('@/features/api-key/services/api-key-service', () => ({
  apiKeyService: {
    list: vi.fn(async () => ({
      items: [],
      meta: { current_page: 1, per_page: 100, total: 0, last_page: 1, from: 0, to: 0 },
      links: { first: '', last: '', prev: null, next: null },
    })),
    create: vi.fn(),
    revoke: vi.fn(),
  },
}));

const transactionalEntries = templateCatalog.filter(entry => entry.kind === 'transactional');

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe('developer console', () => {
  // The tab loads on first open; loading it here keeps a busy machine from timing a test out.
  beforeAll(async () => {
    await import('@/features/developer/components/transactional-templates-tab');
  });

  beforeEach(() => {
    window.sessionStorage.clear();
    toast.success.mockReset();
    state.search = 'org=1';
    state.replace.mockReset();
    state.organizations.data = organizations('owner');
    state.domains.data = [
      domain({ domain: 'mail.example.com', kind: 'shared' }),
      domain({ domain: 'acme.example', kind: 'organization' }),
    ];
    state.templates.data = [summary()];
    state.template.data = template();
    state.templateKinds = [];
    state.save.isPending = false;
    state.save.mutateAsync.mockReset();
  });

  it('developer console keeps tab and mode in the URL', () => {
    state.search = 'org=1&tab=bogus&mode=nope';
    const view = renderConsole();
    const tablist = screen.getByRole('tablist');
    expect(
      within(tablist)
        .getAllByRole('tab')
        .map(tab => tab.textContent)
    ).toEqual([
      'Quick start',
      'API keys',
      'Send log',
      'Templates',
      'Webhooks',
      'Limits & protection',
    ]);
    // Unknown values fall back to the first tab and live mode.
    expect(screen.getByRole('tab', { name: 'Quick start' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Live' })).toHaveAttribute('aria-pressed', 'true');

    selectTab('Templates');
    expect(state.replace).toHaveBeenLastCalledWith(
      '/console/developers?org=1&tab=templates&mode=live',
      { scroll: false }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Test' }));
    expect(state.replace).toHaveBeenLastCalledWith(
      '/console/developers?org=1&tab=start&mode=test',
      { scroll: false }
    );

    // A reload of the shared URL shows the same tab and mode.
    state.search = 'org=1&tab=templates&mode=test';
    view.rerender(wrap());
    expect(screen.getByRole('tab', { name: 'Templates' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Test' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows the not-enabled state when the instance has transactional mail off', () => {
    state.domains.data = [domain({ transactional_enabled: false })];
    renderConsole();
    expect(screen.getByText('Transactional mail is not enabled')).toBeInTheDocument();
    // API keys and webhooks do not depend on transactional mail, so the tabs stay.
    expect(screen.getByRole('tab', { name: 'API keys' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Setup steps' })).toBeNull();
  });

  it('member sees transactional templates read-only', async () => {
    // The developer grant opens the tab; without a scope the API refuses developer writes.
    state.organizations.data = organizations('member', {
      features: { ...memberGrants, developer: true },
    });
    state.search = 'org=1&tab=templates';
    const { container } = renderConsole();

    // The templates tab loads on first open.
    const list = await screen.findByRole('list', { name: 'Transactional templates' });
    expect(state.templateKinds.every(kind => kind === 'transactional')).toBe(true);
    expect(state.templateKinds.length).toBeGreaterThan(0);
    expect(within(list).getByText('Signup code')).toBeInTheDocument();
    expect(within(list).getByText('signup-code')).toBeInTheDocument();
    expect(within(list).getByText('Contains secrets')).toBeInTheDocument();

    expect(screen.getByText('{{app|Acme}} code: {{code}}')).toBeInTheDocument();
    expect(screen.getByText('Your code is {{code}}.')).toBeInTheDocument();
    expect(screen.getByText('{{code}} · secret')).toBeInTheDocument();
    expect(screen.getByText('{{app}}')).toBeInTheDocument();
    // The preview renders the sample values in the sandboxed frame.
    const frame = container.querySelector('iframe');
    expect(frame?.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox');
    expect(frame?.getAttribute('srcdoc')).toContain('Your Acme code is <b>482913</b>');

    expect(screen.queryByRole('button', { name: 'New template' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(
      screen.getByText('Only owners, admins, and developers can change transactional templates.')
    ).toBeInTheDocument();
  });

  it.each(transactionalEntries)(
    'prefills the dialog with $slug, and what it saves meets the contract',
    async entry => {
      state.templates.data = [];
      state.save.mutateAsync.mockResolvedValue(template());
      for (const language of locales) {
        window.sessionStorage.clear();
        state.save.mutateAsync.mockClear();
        state.search = `org=1&tab=templates&starter=${entry.slug}&lang=${language}`;
        const view = renderConsole();
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByLabelText('Key')).toHaveValue(entry.slug);
        expect(state.replace).toHaveBeenLastCalledWith(
          '/console/developers?org=1&tab=templates&mode=live',
          { scroll: false }
        );
        fireEvent.change(within(dialog).getByLabelText('Sender local part'), {
          target: { value: 'no-reply' },
        });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(state.save.mutateAsync).toHaveBeenCalledOnce());
        const [{ input }] = state.save.mutateAsync.mock.calls[0] as [{ input: MailTemplateInput }];
        // The rules of "Transactional templates" in contracts/mail/DELIVERY.md.
        expect(input.kind).toBe('transactional');
        expect(input.key).toMatch(/^[a-z][a-z0-9-]{0,63}$/u);
        expect(input.from_address).toBe('no-reply@acme.example');
        expect(input.design).toBeNull();
        const uses = templateFallbacks({
          subject: input.subject,
          html: input.html ?? '',
          text: input.text ?? '',
        });
        const declared = [...(input.variable_definitions ?? [])];
        expect(declared.map(item => item.name).sort()).toEqual(uses?.map(use => use.name));
        for (const { name, secret, required } of declared) {
          expect({ secret, required }).toEqual(entry.definitions?.[name]);
          if (secret) expect(required).toBe(true);
          expect(uses?.find(use => use.name === name)?.fallback === null).toBe(required);
          expect(input.sample_variables?.[name]).toBeTruthy();
        }
        view.unmount();
      }
    }
  );

  it('asks before a library template replaces an unfinished one', async () => {
    state.search = 'org=1&tab=templates';
    const first = renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Half done' } });
    first.unmount();

    state.search = 'org=1&tab=templates&starter=signup-code';
    const second = renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Keep mine' }));
    expect(screen.getByLabelText('Name')).toHaveValue('Half done');
    second.unmount();

    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Replace it' }));
    expect(screen.getByLabelText('Name')).toHaveValue('Sign-up code');
    // `signup-code` is taken by the team's own template.
    expect(screen.getByLabelText('Key')).toHaveValue('signup-code-2');
  });

  it('a developer writes templates only from domains in their scope', async () => {
    state.organizations.data = organizations('member', {
      features: { ...memberGrants, developer: true },
      developer_scope: { all_domains: false, domains: ['acme.example'] },
    });
    state.domains.data = [
      domain({ domain: 'mail.example.com', kind: 'shared' }),
      domain({ domain: 'acme.example', kind: 'organization' }),
      domain({ domain: 'other.example', kind: 'organization' }),
    ];
    state.search = 'org=1&tab=templates';
    renderConsole();

    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    const dialog = screen.getByRole('dialog');
    const sender = within(dialog).getByLabelText('Sender domain');
    fireEvent.keyDown(sender, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([
      'acme.example',
    ]);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  });

  it('marks a template whose sender left the developer scope read-only', async () => {
    state.organizations.data = organizations('member', {
      features: { ...memberGrants, developer: true },
      developer_scope: { all_domains: false, domains: ['other.example'] },
    });
    state.templates.data = [summary({ outside_sending_scope: true })];
    state.template.data = template({ outside_sending_scope: true });
    state.search = 'org=1&tab=templates';
    renderConsole();

    const list = await screen.findByRole('list', { name: 'Transactional templates' });
    expect(within(list).getByText('Out of scope')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Its sender domain is no longer in your scope, so this template is read-only.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    // Creating stays possible inside the scope.
    expect(screen.getByRole('button', { name: 'New template' })).toBeInTheDocument();
  });

  it('admin edits a transactional template and secret fallback is disabled', async () => {
    state.search = 'org=1&tab=templates';
    state.save.mutateAsync.mockResolvedValue(template({ name: 'Sign-up code' }));
    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).getByLabelText('Name')).toHaveValue('Signup code');
    expect(within(dialog).getByLabelText('Key')).toHaveValue('signup-code');
    expect(within(dialog).getByLabelText('Sender local part')).toHaveValue('no-reply');
    expect(within(dialog).getByLabelText('Sender domain')).toHaveTextContent('acme.example');
    // A secret is always required and never has a fallback.
    expect(within(dialog).getByLabelText('Fallback for code')).toBeDisabled();
    expect(within(dialog).getByRole('checkbox', { name: 'Secret: code' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Required: code' })).toBeDisabled();
    expect(within(dialog).getByLabelText('Fallback for app')).toBeEnabled();
    expect(within(dialog).getByLabelText('Fallback for app')).toHaveValue('Acme');

    // Marking app secret drops its fallback from every placeholder.
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Secret: app' }));
    expect(within(dialog).getByLabelText('Fallback for app')).toBeDisabled();
    expect(within(dialog).getByLabelText('Subject')).toHaveValue('{{app}} code: {{code}}');

    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'Sign-up code' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.save.mutateAsync).toHaveBeenCalled());
    const [{ input, templateId }] = state.save.mutateAsync.mock.calls[0] as [
      { input: Record<string, unknown>; templateId?: number },
    ];
    expect(templateId).toBe(7);
    expect(input).toMatchObject({
      name: 'Sign-up code',
      kind: 'transactional',
      key: 'signup-code',
      from_address: 'no-reply@acme.example',
      from_name: 'Acme',
      subject: '{{app}} code: {{code}}',
      variable_definitions: [
        { name: 'app', secret: true, required: true },
        { name: 'code', secret: true, required: true },
      ],
    });
    expect(toast.success).toHaveBeenCalledWith('Template saved');
  });

  it('key taken shows inline error', async () => {
    state.search = 'org=1&tab=templates';
    state.save.mutateAsync.mockRejectedValue(
      new ApiError('taken', ApiErrorCode.MAILBOX_TEMPLATE_KEY_TAKEN, 409)
    );
    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Welcome' } });
    fireEvent.change(within(dialog).getByLabelText('Key'), { target: { value: 'signup-code' } });
    fireEvent.change(within(dialog).getByLabelText('Sender local part'), {
      target: { value: 'hello' },
    });
    fireEvent.change(within(dialog).getByLabelText('Subject'), {
      target: { value: 'Welcome {{name|friend}}' },
    });
    fireEvent.change(within(dialog).getByLabelText('Plain text body'), {
      target: { value: 'Hi {{name|friend}}' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    const key = within(dialog).getByLabelText('Key');
    await waitFor(() => expect(key).toHaveAttribute('aria-invalid', 'true'));
    expect(within(dialog).getByText('Another template already uses this key.')).toBeInTheDocument();
    const [{ input, templateId }] = state.save.mutateAsync.mock.calls[0] as [
      { input: Record<string, unknown>; templateId?: number },
    ];
    expect(templateId).toBeUndefined();
    expect(input).toMatchObject({
      kind: 'transactional',
      from_address: 'hello@acme.example',
      variable_definitions: [{ name: 'name', secret: false, required: false }],
    });
  });

  it('shows an invalid template as a form error', async () => {
    state.search = 'org=1&tab=templates';
    state.save.mutateAsync.mockRejectedValue(
      new ApiError('invalid', ApiErrorCode.MAILBOX_TEMPLATE_INVALID, 422)
    );
    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      messages.mailbox.errors.templateInvalid
    );
  });

  it('shows a link to domain settings when a manager has no verified domain', async () => {
    state.domains.data = [domain({ domain: 'mail.example.com', kind: 'shared' })];
    state.templates.data = [];
    state.search = 'org=1&tab=templates';
    renderConsole();

    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(messages.developer.dialog.noDomain)).toBeInTheDocument();
    const link = within(dialog).getByRole('link', {
      name: messages.developer.dialog.connectDomain,
    });
    expect(link).toHaveAttribute('href', '/console/admin/domains?org=1');
    expect(within(dialog).getByLabelText('Sender domain')).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('shows an admin hint without a link when a non-manager developer has no domain', async () => {
    state.organizations.data = organizations('member', {
      features: { ...memberGrants, developer: true },
      developer_scope: { all_domains: false, domains: [] },
    });
    state.domains.data = [domain({ domain: 'mail.example.com', kind: 'shared' })];
    state.templates.data = [];
    state.search = 'org=1&tab=templates';
    renderConsole();

    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(messages.developer.dialog.noDomain)).toBeInTheDocument();
    expect(
      within(dialog).getByText(messages.developer.dialog.noDomainAdminHint)
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('link')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('restores a new-template draft after leaving via the domain link and isolates by org and edit mode', async () => {
    state.domains.data = [domain({ domain: 'mail.example.com', kind: 'shared' })];
    state.templates.data = [];
    state.search = 'org=1&tab=templates';
    const view = renderConsole();

    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    let dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Login code' } });
    fireEvent.change(within(dialog).getByLabelText('Key'), { target: { value: 'login-code' } });
    fireEvent.change(within(dialog).getByLabelText('Sender local part'), {
      target: { value: 'auth' },
    });
    fireEvent.change(within(dialog).getByLabelText('Sender name'), {
      target: { value: 'Acme Auth' },
    });
    fireEvent.change(within(dialog).getByLabelText('Subject'), {
      target: { value: '{{app|Acme}} code {{code}}' },
    });
    fireEvent.change(within(dialog).getByLabelText('Plain text body'), {
      target: { value: 'Your code is {{code}}' },
    });
    fireEvent.change(within(dialog).getByLabelText('HTML body'), {
      target: { value: '<p>Your code is {{code}}</p>' },
    });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Secret: code' }));
    fireEvent.change(within(dialog).getByLabelText('Sample value for code'), {
      target: { value: '654321' },
    });

    fireEvent.click(
      within(dialog).getByRole('link', { name: messages.developer.dialog.connectDomain })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    const savedOrg1Draft = window.sessionStorage.getItem('zmail.transactionalTemplateDraft.1');
    expect(savedOrg1Draft).not.toBeNull();

    // After verifying a domain and returning, reopening New template restores everything.
    state.domains.data = [
      domain({ domain: 'mail.example.com', kind: 'shared' }),
      domain({ domain: 'acme.example', kind: 'organization' }),
    ];
    view.rerender(wrap());
    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    dialog = screen.getByRole('dialog');

    expect(within(dialog).getByLabelText('Name')).toHaveValue('Login code');
    expect(within(dialog).getByLabelText('Key')).toHaveValue('login-code');
    expect(within(dialog).getByLabelText('Sender local part')).toHaveValue('auth');
    expect(within(dialog).getByLabelText('Sender domain')).toHaveTextContent('acme.example');
    expect(within(dialog).getByLabelText('Sender name')).toHaveValue('Acme Auth');
    expect(within(dialog).getByLabelText('Subject')).toHaveValue('{{app|Acme}} code {{code}}');
    expect(within(dialog).getByLabelText('Plain text body')).toHaveValue('Your code is {{code}}');
    expect(within(dialog).getByLabelText('HTML body')).toHaveValue('<p>Your code is {{code}}</p>');
    expect(within(dialog).getByRole('checkbox', { name: 'Secret: code' })).toBeChecked();
    expect(within(dialog).getByLabelText('Sample value for code')).toHaveValue('654321');
    fireEvent.keyDown(dialog, { key: 'Escape' });

    // Editing an existing template never writes or overwrites the new-template draft.
    state.templates.data = [summary()];
    state.template.data = template();
    view.rerender(wrap());
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Edited name' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(window.sessionStorage.getItem('zmail.transactionalTemplateDraft.1')).toBe(
      savedOrg1Draft
    );

    // A different organization does not inherit org 1's draft.
    state.organizations.data = {
      ...organizations('owner'),
      items: [{ ...organizations('owner').items[0], id: 2, name: 'Beta', slug: 'beta' }],
    };
    state.search = 'org=2&tab=templates';
    view.rerender(wrap());
    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    expect(within(screen.getByRole('dialog')).getByLabelText('Name')).toHaveValue('');
  });

  it('drops a stale stored domain when restoring a new-template draft', async () => {
    window.sessionStorage.setItem(
      'zmail.transactionalTemplateDraft.1',
      JSON.stringify({
        name: 'Login code',
        key: 'login-code',
        localPart: 'auth',
        domain: 'removed.example',
        fromName: 'Acme Auth',
        subject: 'Your code',
        html: '',
        text: '123456',
        samples: {},
        definitions: {},
      })
    );
    state.domains.data = [domain({ domain: 'mail.example.com', kind: 'shared' })];
    state.templates.data = [];
    state.search = 'org=1&tab=templates';
    renderConsole();

    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).getByLabelText('Name')).toHaveValue('Login code');
    expect(within(dialog).getByLabelText('Sender domain')).toBeDisabled();
    expect(within(dialog).getByLabelText('Sender domain')).not.toHaveTextContent('removed.example');
    expect(within(dialog).getByText(messages.developer.dialog.noDomain)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('clears the new-template draft after saving', async () => {
    state.templates.data = [];
    state.search = 'org=1&tab=templates';
    state.save.mutateAsync.mockResolvedValue(
      template({ id: 9, name: 'Login code', key: 'login-code' })
    );
    renderConsole();

    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    let dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Login code' } });
    fireEvent.change(within(dialog).getByLabelText('Key'), { target: { value: 'login-code' } });
    fireEvent.change(within(dialog).getByLabelText('Sender local part'), {
      target: { value: 'auth' },
    });
    fireEvent.change(within(dialog).getByLabelText('Subject'), {
      target: { value: 'Your code' },
    });
    fireEvent.change(within(dialog).getByLabelText('Plain text body'), {
      target: { value: '123456' },
    });
    expect(window.sessionStorage.getItem('zmail.transactionalTemplateDraft.1')).not.toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.save.mutateAsync).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.sessionStorage.getItem('zmail.transactionalTemplateDraft.1')).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Name')).toHaveValue('');
    expect(within(dialog).getByLabelText('Key')).toHaveValue('');
    expect(within(dialog).getByLabelText('Subject')).toHaveValue('');
    expect(within(dialog).getByLabelText('Plain text body')).toHaveValue('');
  });

  it('clears the new-template draft when the user explicitly cancels', async () => {
    state.templates.data = [];
    state.search = 'org=1&tab=templates';
    renderConsole();

    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    let dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Login code' } });
    fireEvent.change(within(dialog).getByLabelText('Key'), { target: { value: 'login-code' } });
    fireEvent.change(within(dialog).getByLabelText('Subject'), {
      target: { value: 'Your code' },
    });
    expect(window.sessionStorage.getItem('zmail.transactionalTemplateDraft.1')).not.toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.sessionStorage.getItem('zmail.transactionalTemplateDraft.1')).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'New template' }));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Name')).toHaveValue('');
    expect(within(dialog).getByLabelText('Key')).toHaveValue('');
    expect(within(dialog).getByLabelText('Subject')).toHaveValue('');
  });
});

function selectTab(name: string) {
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 });
}

const memberGrants = {
  broadcasts: false,
  contacts: true,
  templates: true,
  api_keys: true,
  mail_clients: true,
  developer: false,
};

function organizations(role: string, extra: Record<string, unknown> = {}) {
  const now = '2026-11-16T10:00:00Z';
  const items = [
    {
      id: 1,
      name: 'Acme',
      slug: 'acme',
      role,
      ...(role === 'member' ? { features: memberGrants } : {}),
      ...extra,
      created_at: now,
      updated_at: now,
    },
  ];
  return {
    items,
    meta: { current_page: 1, per_page: 20, total: 1, last_page: 1, from: 1, to: 1 },
    links: { first: '', last: '', prev: null, next: null },
  };
}

function domain(overrides: Record<string, unknown> = {}) {
  return {
    domain: 'mail.example.com',
    kind: 'shared',
    max_mailboxes: 50,
    provider: 'cloudflare',
    inbound_enabled: true,
    daily_send_limit: 200,
    daily_broadcast_limit: 200,
    daily_transactional_limit: 200,
    transactional_recipient_limit_per_minute: 3,
    transactional_key_limit_per_second: 20,
    simulator_domain: 'test.zmail.im',
    broadcasts_enabled: true,
    custom_domains_enabled: true,
    transactional_enabled: true,
    ...overrides,
  };
}

function summary(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    name: 'Signup code',
    subject: '{{app|Acme}} code: {{code}}',
    variables: ['app', 'code'],
    created_at: '2026-11-16T10:00:00Z',
    updated_at: '2026-11-16T10:00:00Z',
    kind: 'transactional',
    key: 'signup-code',
    from: { address: 'no-reply@acme.example', name: 'Acme' },
    variable_definitions: [
      { name: 'app', secret: false, required: false },
      { name: 'code', secret: true, required: true },
    ],
    ...overrides,
  };
}

function template(overrides: Record<string, unknown> = {}) {
  return {
    ...summary(),
    html_body: '<p>Your {{app|Acme}} code is <b>{{code}}</b></p>',
    text_body: 'Your code is {{code}}.',
    sample_variables: { code: '482913' },
    design: null,
    ...overrides,
  };
}

function wrap() {
  return (
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
        <DeveloperConsole />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function renderConsole() {
  return render(wrap());
}
