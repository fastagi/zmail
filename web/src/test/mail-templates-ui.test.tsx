import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MailTemplates } from '@/features/mailbox/components/mail-templates';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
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
  const mutation = () => ({ isPending: false, mutateAsync: vi.fn() });
  return {
    organizations: query(),
    mailboxes: query(),
    templates: query(),
    template: query(),
    templateCalls: [] as (number | null)[],
    templateKinds: [] as unknown[],
    save: mutation(),
    remove: mutation(),
    test: mutation(),
  };
});

vi.mock('sonner', () => ({ toast }));
vi.mock('next/navigation', async () => (await import('./address-navigation')).navigation);
vi.mock('@/features/auth/store/auth-store', () => ({
  useCurrentUser: () => ({ email: 'ann@example.com' }),
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useOrganizations: () => state.organizations,
}));
vi.mock('@/features/mailbox/hooks/use-mailbox', () => ({
  useMailboxes: () => state.mailboxes,
}));
vi.mock('@/features/mailbox/hooks/use-mail-templates', () => ({
  useMailTemplates: (_organizationId: number, kind?: string) => {
    state.templateKinds.push(kind);
    return state.templates;
  },
  useMailTemplate: (_organizationId: number, templateId: number | null) => {
    state.templateCalls.push(templateId);
    return state.template;
  },
  useSaveMailTemplate: () => state.save,
  useDeleteMailTemplate: () => state.remove,
  useSendMailTemplateTest: () => state.test,
}));

describe('mail templates console', () => {
  beforeEach(() => {
    window.history.pushState(null, '', '/console/mail-templates?org=1');
    toast.success.mockReset();
    toast.error.mockReset();
    state.organizations.data = page([
      { id: 1, name: 'Acme', slug: 'acme', role: 'owner', created_at: now(), updated_at: now() },
    ]);
    state.mailboxes.data = [
      {
        id: 2,
        address: 'hello@mail.example.com',
        display_name: '',
        type: 'shared',
        owner_user_id: null,
        awaiting_handover: false,
        sealed_before: null,
        webhooks_enabled: false,
        access: {
          view: true,
          send: true,
          manage_members: true,
          administer: true,
          see_history: true,
        },
        unread_count: 0,
        created_at: now(),
      },
    ];
    state.templates.data = [summary()];
    state.template.data = template();
    state.templateCalls = [];
    state.templateKinds = [];
    for (const mutation of [state.save, state.remove, state.test]) {
      mutation.isPending = false;
      mutation.mutateAsync.mockReset();
    }
  });

  it('lists templates with their variables and offers to create one', () => {
    renderTemplates();
    expect(screen.getByRole('button', { name: 'Edit Welcome' })).toBeInTheDocument();
    expect(screen.getByText('Welcome, {{first_name|friend}}')).toBeInTheDocument();
    expect(screen.getByText('code · first_name')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New template' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Browse templates' })).toBeInTheDocument();
  });

  it('searches templates by name and subject', () => {
    renderTemplates();
    const search = screen.getByRole('searchbox', { name: 'Search templates' });
    fireEvent.change(search, { target: { value: 'nothing like it' } });
    expect(screen.getByText('No templates match your search.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Welcome' })).toBeNull();

    fireEvent.change(search, { target: { value: 'WELC' } });
    expect(screen.getByRole('button', { name: 'Edit Welcome' })).toBeInTheDocument();
  });

  it('templates page lists only standard templates', () => {
    renderTemplates();
    expect(state.templateKinds.length).toBeGreaterThan(0);
    expect(state.templateKinds.every(kind => kind === 'standard')).toBe(true);
  });

  it('leads an empty team to the library, or to a blank template', () => {
    state.templates.data = [];
    renderTemplates();
    expect(screen.getByText('No templates yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Browse templates' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start blank' }));
    expect(screen.getByText(/No blocks yet/u)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing is saved yet/u)).toBeNull();
  });

  it('saves a library template as an ordinary one and leads on to a broadcast', async () => {
    const { container } = renderTemplates();
    await startFromLibrary('Welcome');
    // The team has a "Welcome" already.
    expect(screen.getByLabelText('Name')).toHaveValue('Welcome 2');
    expect(screen.queryByRole('link', { name: 'Use in a broadcast' })).toBeNull();
    const frame = container.querySelector('iframe');
    expect(frame?.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox');
    expect(frame?.getAttribute('srcdoc')).toContain('Hi Ann,');

    state.save.mutateAsync.mockImplementation(({ input }) =>
      Promise.resolve(template({ ...input, id: 9, html_body: input.html, text_body: input.text }))
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('link', { name: 'Use in a broadcast' })).toHaveAttribute(
      'href',
      '/console/mail-broadcasts?org=1&template=9'
    );
    const [{ input, templateId }] = state.save.mutateAsync.mock.calls[0] as [
      { input: Record<string, unknown>; templateId?: number },
    ];
    expect(templateId).toBeUndefined();
    expect(input).toMatchObject({
      name: 'Welcome 2',
      subject: 'Welcome to Acme',
      sample_variables: { first_name: 'Ann', action_url: 'https://example.com/start' },
    });
    expect(screen.queryByText(/Nothing is saved yet/u)).toBeNull();
  });

  it('offers no broadcast for a reply, or without the grant', async () => {
    state.save.mutateAsync.mockImplementation(({ input }) =>
      Promise.resolve(template({ ...input, id: 9, html_body: input.html, text_body: input.text }))
    );
    const view = renderTemplates();
    await startFromLibrary('Quote follow-up');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Use in a broadcast' })).toBeNull();
    view.unmount();

    asMember({ broadcasts: false });
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    expect(screen.queryByRole('link', { name: 'Use in a broadcast' })).toBeNull();
  });

  it('suggests another name when a new template meets one it did not know of', async () => {
    state.save.mutateAsync.mockRejectedValue(
      new ApiError('taken', ApiErrorCode.MAILBOX_TEMPLATE_NAME_TAKEN, 409)
    );
    renderTemplates();
    await startFromLibrary('Newsletter');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText(
        'There is already a template with this name. We suggested another one.'
      )
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('Newsletter 2');
  });

  it('keeps the edits when the team has no room for another template', async () => {
    state.save.mutateAsync.mockRejectedValue(
      new ApiError('full', ApiErrorCode.MAILBOX_TEMPLATE_LIMIT_REACHED, 409)
    );
    renderTemplates();
    await startFromLibrary('Newsletter');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Delete one you no longer use/u)).toBeInTheDocument();
    expect(screen.getByLabelText('Subject')).toHaveValue('{{issue_title}}');
  });

  it('builds a new template from blocks and saves the design with the rendered bodies', async () => {
    state.save.mutateAsync.mockResolvedValue(template({ id: 9, name: 'Launch' }));
    const { container } = renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'New template' }));
    expect(screen.getByRole('button', { name: 'Visual' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/No blocks yet/u)).toBeInTheDocument();

    const add = screen.getByRole('group', { name: 'Add' });
    fireEvent.click(within(add).getByRole('button', { name: 'Heading' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Heading' }), {
      target: { value: 'Big news, {{first_name|friend}}' },
    });
    fireEvent.click(within(add).getByRole('button', { name: 'Button' }));
    expect(screen.getAllByText(/The button is left out of the email/u)).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'See what is new' } });
    fireEvent.change(screen.getByLabelText('Link'), {
      target: { value: 'https://acme.example/new' },
    });
    expect(screen.queryByText(/The button is left out of the email/u)).toBeNull();

    // The preview shows the rendered blocks with sample values.
    const srcdoc = container.querySelector('iframe')?.getAttribute('srcdoc') ?? '';
    expect(srcdoc).toContain('Big news, friend');
    expect(srcdoc).toContain('href="https://acme.example/new"');

    // The heading moves below the button and back.
    fireEvent.click(screen.getByRole('button', { name: 'Move Heading down' }));
    const order = () =>
      Array.from(container.querySelectorAll('li[data-block-type]')).map(item =>
        item.getAttribute('data-block-type')
      );
    expect(order()).toEqual(['button', 'heading']);
    fireEvent.click(screen.getByRole('button', { name: 'Move Heading up' }));
    expect(order()).toEqual(['heading', 'button']);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Launch' } });
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'What is new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.save.mutateAsync).toHaveBeenCalled());
    const [{ input }] = state.save.mutateAsync.mock.calls[0] as [
      { input: Record<string, unknown> },
    ];
    const design = input.design as { version: number; blocks: { type: string }[] };
    expect(design.version).toBe(1);
    expect(design.blocks.map(block => block.type)).toEqual(['heading', 'button']);
    expect(input.html).toContain('Big news, {{first_name|friend}}');
    expect(input.text).toBe(
      'Big news, {{first_name|friend}}\n\nSee what is new: https://acme.example/new'
    );
  });

  it('opens a visual template in the visual editor and switches to HTML after confirmation', async () => {
    state.template.data = template({
      design: {
        version: 1,
        settings: {},
        blocks: [{ id: 'a', type: 'text', text: 'Hello **there**', align: 'left' }],
      },
    });
    state.save.mutateAsync.mockResolvedValue(template());
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    expect(screen.getByRole('textbox', { name: 'Text' })).toHaveValue('Hello **there**');
    expect(screen.queryByLabelText('HTML body')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'HTML' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Switch to HTML' }));
    expect(screen.getByLabelText('HTML body')).toHaveValue(
      '<p>Hi {{first_name|friend}}, code {{code}}</p>'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.save.mutateAsync).toHaveBeenCalled());
    const [{ input }] = state.save.mutateAsync.mock.calls[0] as [
      { input: Record<string, unknown> },
    ];
    expect(input.design).toBeNull();
  });

  it('keeps an HTML template in the HTML editor until a visual design is started', () => {
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    expect(screen.getByRole('button', { name: 'HTML' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Visual' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Start a visual design' })
    );
    expect(screen.queryByLabelText('HTML body')).toBeNull();
    expect(screen.getByText(/No blocks yet/u)).toBeInTheDocument();
  });

  it('warns about missing values and malformed placeholders while editing', () => {
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    expect(state.templateCalls).toContain(4);

    fireEvent.change(screen.getByLabelText('code'), { target: { value: '' } });
    expect(
      screen.getByText('No value and no fallback: code. A real send must give them.')
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('HTML body'), {
      target: { value: '<p>{{first name}}</p>' },
    });
    expect(screen.getByText(/A placeholder is malformed/u)).toBeInTheDocument();
  });

  it('explains a name that is already taken', async () => {
    state.save.mutateAsync.mockRejectedValue(
      new ApiError('taken', ApiErrorCode.MAILBOX_TEMPLATE_NAME_TAKEN, 409)
    );
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Another template already has this name.')).toBeInTheDocument();
    expect(state.save.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ templateId: 4 }));
  });

  it('sends a test from a mailbox to the given addresses', async () => {
    state.test.mutateAsync.mockResolvedValue({});
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    const dialog = screen.getByRole('dialog');
    // A test usually goes to the person sending it.
    expect(within(dialog).getByLabelText('To')).toHaveValue('ann@example.com');
    expect(within(dialog).getByText(/It counts toward your sending limit/u)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('From')).toHaveTextContent('hello@mail.example.com');

    fireEvent.change(within(dialog).getByLabelText('To'), { target: { value: 'not an address' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send test' }));
    expect(
      await within(dialog).findByText(/Enter 1 to 50 plain email addresses/u)
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('To'), {
      target: { value: 'QA@example.com, dev@example.com' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send test' }));
    await waitFor(() =>
      expect(state.test.mutateAsync).toHaveBeenCalledWith({
        templateId: 4,
        input: { mailbox_id: 2, to: ['qa@example.com', 'dev@example.com'] },
      })
    );
    expect(toast.success).toHaveBeenCalledWith('Test sent');
  });

  it('says how to get a mailbox a test can go from', () => {
    state.mailboxes.data = [];
    const view = renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    expect(screen.getByRole('link', { name: 'Create a mailbox' })).toHaveAttribute(
      'href',
      '/console/admin/mailboxes?org=1'
    );
    view.unmount();

    asMember({});
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    expect(screen.getByText('Ask an admin for a mailbox you can send from.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create a mailbox' })).toBeNull();
  });

  it('says a test send at the limit is queued', async () => {
    state.test.mutateAsync.mockResolvedValue({ status: 'queued', queued_reason: 'send_limit' });
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('To'), { target: { value: 'qa@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send test' }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Send limit reached. Your message is queued and will be sent automatically.'
      )
    );
    expect(toast.success).not.toHaveBeenCalledWith('Test sent');
  });

  it('auto-saves unsaved edits before opening the test dialog', async () => {
    const updated = template({ subject: 'Updated welcome, {{first_name|friend}}' });
    state.save.mutateAsync.mockResolvedValue(updated);
    state.test.mutateAsync.mockResolvedValue({});
    renderTemplates();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    fireEvent.change(screen.getByLabelText('Subject'), {
      target: { value: 'Updated welcome, {{first_name|friend}}' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));

    const dialog = await screen.findByRole('dialog');
    expect(state.save.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        templateId: 4,
        input: expect.objectContaining({
          subject: 'Updated welcome, {{first_name|friend}}',
        }),
      })
    );
    expect(toast.success).toHaveBeenCalledWith('Template saved');
    expect(within(dialog).queryByText('Save your changes before sending a test.')).toBeNull();

    fireEvent.change(within(dialog).getByLabelText('To'), { target: { value: 'qa@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send test' }));
    await waitFor(() =>
      expect(state.test.mutateAsync).toHaveBeenCalledWith({
        templateId: 4,
        input: { mailbox_id: 2, to: ['qa@example.com'] },
      })
    );
  });

  it('validates and auto-saves a new template when Send test is clicked', async () => {
    state.save.mutateAsync.mockResolvedValue(template({ id: 12, name: 'Quick test' }));
    state.test.mutateAsync.mockResolvedValue({});
    renderTemplates();

    fireEvent.click(screen.getByRole('button', { name: 'New template' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    expect(
      screen.getByText(
        'Check the template: a name, a one-line subject, an HTML or text body, and well-formed placeholders are required.'
      )
    ).toBeInTheDocument();
    expect(state.save.mutateAsync).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Quick test' } });
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Hello' } });
    const add = screen.getByRole('group', { name: 'Add' });
    fireEvent.click(within(add).getByRole('button', { name: 'Text' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Text' }), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));

    const dialog = await screen.findByRole('dialog');
    expect(state.save.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ name: 'Quick test' }),
      })
    );
    expect(toast.success).toHaveBeenCalledWith('Template created');

    fireEvent.change(within(dialog).getByLabelText('To'), { target: { value: 'qa@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send test' }));
    await waitFor(() =>
      expect(state.test.mutateAsync).toHaveBeenCalledWith({
        templateId: 12,
        input: { mailbox_id: 2, to: ['qa@example.com'] },
      })
    );
  });

  it('prompts before discarding unsaved edits when navigating back', () => {
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));

    const cleanUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);

    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Draft edit' } });

    const dirtyUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Back to templates' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Discard unsaved changes?')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Your edits to this template have not been saved yet.')
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByLabelText('Subject')).toHaveValue('Draft edit');

    fireEvent.click(screen.getByRole('button', { name: 'Back to templates' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard changes' })
    );
    expect(screen.getByRole('button', { name: 'New template' })).toBeInTheDocument();
  });

  it('copies an API example with the saved template, and only with the API keys grant', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const view = renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy API example' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('API example copied'));
    const body = JSON.parse(writeText.mock.calls[0]?.[0] as string) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(['from', 'to', 'template']);
    expect(body.to).toEqual(['recipient@example.com']);
    expect(body.template).toMatchObject({ id: 4 });
    vi.unstubAllGlobals();
    view.unmount();

    asMember({ api_keys: false });
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    openMore();
    expect(screen.getByRole('menuitem', { name: 'Delete template' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Copy API example' })).toBeNull();
  });

  it('deletes a template after confirmation and returns to the list', async () => {
    state.remove.mutateAsync.mockResolvedValue(undefined);
    renderTemplates();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete template' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(state.remove.mutateAsync).toHaveBeenCalledWith(4));
    expect(toast.success).toHaveBeenCalledWith('Template deleted');
    expect(await screen.findByRole('button', { name: 'New template' })).toBeInTheDocument();
  });
});

function openMore() {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' });
}

async function startFromLibrary(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Browse templates' }));
  fireEvent.click(await screen.findByRole('button', { name: `Preview ${name}` }));
  fireEvent.click(await screen.findByRole('button', { name: 'Use template' }));
  await screen.findByLabelText('Name');
}

function asMember(features: Record<string, boolean>) {
  state.organizations.data = page([
    {
      id: 1,
      name: 'Acme',
      slug: 'acme',
      role: 'member',
      features: {
        broadcasts: true,
        contacts: true,
        templates: true,
        api_keys: true,
        mail_clients: true,
        developer: false,
        ...features,
      },
      created_at: now(),
      updated_at: now(),
    },
  ]);
}

function summary() {
  return {
    id: 4,
    name: 'Welcome',
    subject: 'Welcome, {{first_name|friend}}',
    variables: ['code', 'first_name'],
    created_at: now(),
    updated_at: now(),
    kind: 'standard',
    key: null,
    from: null,
    variable_definitions: [],
  };
}

function template(overrides: Record<string, unknown> = {}) {
  return {
    ...summary(),
    html_body: '<p>Hi {{first_name|friend}}, code {{code}}</p>',
    text_body: 'Code {{code}}',
    sample_variables: { first_name: 'Ann', code: '1234' },
    design: null,
    ...overrides,
  };
}

function page(items: unknown[]) {
  return {
    items,
    meta: {
      current_page: 1,
      per_page: 20,
      total: items.length,
      last_page: 1,
      from: 1,
      to: items.length,
    },
    links: { first: '', last: '', prev: null, next: null },
  };
}

function now() {
  return '2026-11-16T10:00:00Z';
}

function renderTemplates() {
  return render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      <MailTemplates />
    </NextIntlClientProvider>
  );
}
