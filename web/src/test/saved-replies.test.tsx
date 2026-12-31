import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { InlineQuickReply } from '@/features/mailbox/components/inline-quick-reply';
import { forgetQuickReplyDrafts } from '@/features/mailbox/components/quick-reply-drafts';
import type { MailMessage } from '@/features/mailbox/types';
import {
  greetingName,
  insertReply,
  replyText,
} from '@/features/mailbox/utils/template-gallery/reply-text';
import { messages } from '@/i18n/modules';

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() })
);
const state = vi.hoisted(() => ({
  organization: {} as Record<string, unknown>,
  templates: vi.fn(),
  template: vi.fn(),
  send: vi.fn(),
}));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/features/mailbox/hooks/use-mail-triage', () => ({
  useMailTriageSetting: () => ({ data: undefined }),
  useMailReplyDraft: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock('@/features/mailbox/hooks/use-mailbox', async importOriginal => ({
  ...(await importOriginal<object>()),
  useSendMailMessage: () => ({ isPending: false, mutateAsync: state.send }),
}));
vi.mock('@/features/mailbox/services/mail-campaign-service', () => ({
  mailCampaignService: { templates: state.templates, template: state.template },
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useOrganizations: () => ({ data: { items: [state.organization] } }),
}));
vi.mock('@/features/auth/store/auth-store', async importOriginal => ({
  ...(await importOriginal<object>()),
  useCurrentUser: () => ({ name: 'Sam Ortiz', email: 'sam@example.com' }),
}));

const message: MailMessage = {
  id: 42,
  mailbox_id: 1,
  direction: 'inbound',
  status: 'received',
  from: { address: 'alice@example.com', name: 'Alice' },
  to: ['hello@zmail.test'],
  cc: [],
  subject: 'Q4 roadmap',
  read: true,
  failure_code: '',
  queued_reason: null,
  last_event: '',
  attachment_count: 0,
  template_id: null,
  created_at: '2026-11-20T09:00:00Z',
  placement: 'default',
  folder_id: null,
  label_ids: [],
  starred: false,
  thread_id: 42,
  trashed_at: null,
  text_body: 'Let us align on Q4.',
  html_body: '',
  message_id: 'msg-42@example.com',
  in_reply_to: '',
  events: [],
  attachments: [],
};

const support = 'Support request received';

describe('saved replies', () => {
  beforeAll(async () => {
    await import('@/features/mailbox/components/saved-replies-menu');
  });

  beforeEach(() => {
    forgetQuickReplyDrafts();
    window.localStorage.clear();
    toast.mockReset();
    toast.error.mockReset();
    state.organization = { id: 10, name: 'Acme', kind: 'team', role: 'owner' };
    state.templates.mockReset().mockResolvedValue([]);
    state.template.mockReset();
    state.send.mockReset().mockResolvedValue({});
  });

  it('puts a built-in reply at the cursor, selects the first detail, and can be undone', async () => {
    renderReply();
    type('Before. After.');
    box().setSelectionRange(7, 7);
    await openMenu();
    expect(await screen.findByText('Save a template to see it here.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: support }));

    expect(box().value).toMatch(
      /^Before\.\nHi Alice,\n\nThanks for getting in touch about \[Topic\]/u
    );
    expect(box().value).toMatch(/\n\nAcme\n After\.$/u);
    expect(box()).toHaveFocus();
    expect(selected()).toBe('[Topic]');
    expect(toast).toHaveBeenCalledWith('Reply inserted', expect.anything());
    const { action } = toast.mock.calls[0]?.[1] as { action: { onClick: () => void } };
    act(() => action.onClick());
    expect(box()).toHaveValue('Before. After.');
  });

  it('asks before sending a reply with details left, also from the keyboard', async () => {
    const view = renderReply();
    type('');
    await openMenu();
    fireEvent.click(await screen.findByRole('button', { name: support }));
    fireEvent.change(box(), { target: { value: box().value.replace('[Topic]', 'the export') } });

    fireEvent.keyDown(box(), { key: 'Enter', metaKey: true });
    let dialog = await screen.findByRole('dialog', { name: 'Some details are not filled in' });
    expect(within(dialog).getByText('Still in your reply: [Reply by]')).toBeInTheDocument();
    const keep = within(dialog).getByRole('button', { name: 'Keep editing' });
    await waitFor(() => expect(keep).toHaveFocus());
    expect(state.send).not.toHaveBeenCalled();
    fireEvent.click(keep);
    await waitFor(() => expect(box()).toHaveFocus());
    expect(selected()).toBe('[Reply by]');

    // The check survives moving to another message and back.
    view.unmount();
    renderReply();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    dialog = await screen.findByRole('dialog', { name: 'Some details are not filled in' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send anyway' }));
    await waitFor(() => expect(state.send).toHaveBeenCalledOnce());
  });

  it('sends without asking once every detail is filled in', async () => {
    renderReply();
    type('');
    await openMenu();
    fireEvent.click(await screen.findByRole('button', { name: support }));
    fireEvent.change(box(), {
      target: { value: box().value.replace('[Topic]', 'x').replace('[Reply by]', 'noon') },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(state.send).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('reads a team template when it is chosen, and says why one cannot be used', async () => {
    state.templates.mockResolvedValue([
      { id: 4, name: 'Order status', subject: 'Order' },
      { id: 5, name: 'Pictures only', subject: 'Pictures' },
      { id: 6, name: 'Gone', subject: 'Gone' },
    ]);
    state.template.mockImplementation(async (_organizationId: number, id: number) => {
      if (id === 6) throw new Error('offline');
      return { id, text_body: id === 4 ? 'Hi {{first_name|there}}, {{order_number}} left.' : ' ' };
    });
    renderReply();
    type('');
    await openMenu();
    expect(state.template).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Order status' }));
    await waitFor(() => expect(box()).toHaveValue('Hi Alice, [order_number] left.'));

    fireEvent.click(screen.getByRole('button', { name: 'Saved replies' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pictures only' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'This template has no plain text, so it cannot be used as a reply.'
      )
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Saved replies' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Gone' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not load this reply. Try again.')
    );
    expect(box()).toHaveValue('Hi Alice, [order_number] left.');
  });

  it.each([
    ['a member without templates', { role: 'member', features: { templates: false } }],
    ['the personal space', { role: 'owner', kind: 'personal' }],
  ])('offers only the built-in replies to %s and requests no list', async (_title, change) => {
    state.organization = { ...state.organization, ...change };
    renderReply();
    type('');
    await openMenu();
    expect(await screen.findByRole('button', { name: support })).toBeInTheDocument();
    expect(screen.queryByText('Team templates')).toBeNull();
    expect(state.templates).not.toHaveBeenCalled();
  });
});

describe('reply text', () => {
  it('greets by display name only when it is a name', () => {
    expect(greetingName(' Alice  Chen ')).toBe('Alice Chen');
    expect(greetingName('alice@example.com')).toBe('');
    expect(greetingName('')).toBe('');
  });

  it('uses defaults, then hints, and never reads a value as a variable', () => {
    const source = 'Hi {{first_name|there}}, {{topic}} {{topic}} {{other}} [[brand]]';
    expect(
      replyText(source, { firstName: '', prompts: { topic: 'Topic' }, signature: '{{x}}' })
    ).toEqual({
      text: 'Hi there, [Topic] [Topic] [other] {{x}}',
      hints: ['[Topic]', '[other]'],
    });
    expect(replyText('{{broken', { firstName: '' })).toBeNull();
  });

  it('keeps what is around the cursor', () => {
    expect(insertReply('ab', 'X', 1)).toEqual({ body: 'a\nX\nb', start: 2, end: 3 });
    expect(insertReply('', 'X', 0)).toEqual({ body: 'X', start: 0, end: 1 });
  });
});

const box = () =>
  screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Write a quick reply…' });
const selected = () => box().value.slice(box().selectionStart, box().selectionEnd);

function type(text: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Reply inline' }));
  fireEvent.change(box(), { target: { value: text } });
}

async function openMenu() {
  fireEvent.click(screen.getByRole('button', { name: 'Saved replies' }));
  await screen.findByRole('searchbox', { name: 'Search replies' });
}

function renderReply() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en-US"
        timeZone="UTC"
        messages={messages as unknown as AbstractIntlMessages}
      >
        <InlineQuickReply
          organizationId={10}
          mailboxId={1}
          mailboxAddress="hello@zmail.test"
          replyTarget={message}
          forwardTarget={message}
          onPopOutReply={vi.fn()}
          onPopOutReplyAll={vi.fn()}
          onForward={vi.fn()}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
