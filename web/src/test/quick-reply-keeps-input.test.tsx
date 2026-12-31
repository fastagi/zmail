import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { InlineQuickReply } from '@/features/mailbox/components/inline-quick-reply';
import {
  forgetQuickReplyDrafts,
  withTypedBody,
} from '@/features/mailbox/components/quick-reply-drafts';
import type { MailMessage } from '@/features/mailbox/types';
import { messages } from '@/i18n/modules';

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() })
);
const aiDraft = vi.hoisted(() => ({ body: 'AI wrote this.' }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/features/mailbox/hooks/use-mail-triage', () => ({
  useMailTriageSetting: () => ({
    data: { available: true, enabled: true, draft_enabled: true },
  }),
  useMailReplyDraft: () => ({
    isPending: false,
    mutate: (_input: unknown, options: { onSuccess: (value: unknown) => void }) =>
      options.onSuccess({ body: aiDraft.body, basis: [] }),
  }),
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

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en-US"
        timeZone="UTC"
        messages={messages as unknown as AbstractIntlMessages}
      >
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function quickReply(
  overrides: Partial<{
    target: MailMessage;
    onPopOutReply: (message: MailMessage, typed?: string) => void;
  }> = {}
) {
  return (
    <InlineQuickReply
      organizationId={10}
      mailboxId={1}
      mailboxAddress="hello@zmail.test"
      replyTarget={overrides.target ?? message}
      forwardTarget={overrides.target ?? message}
      onPopOutReply={overrides.onPopOutReply ?? vi.fn()}
      onPopOutReplyAll={vi.fn()}
      onForward={vi.fn()}
    />
  );
}

const box = () => screen.queryByRole('textbox', { name: 'Write a quick reply…' });

function openAndType(text: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Reply inline' }));
  fireEvent.change(box()!, { target: { value: text } });
}

/** The Undo action of the last plain toast. */
function undoOfLastToast(): () => void {
  const options = toast.mock.calls.at(-1)?.[1] as { action: { onClick: () => void } };
  return options.action.onClick;
}

describe('quick reply keeps what the member typed', () => {
  beforeEach(() => {
    forgetQuickReplyDrafts();
    toast.mockReset();
    aiDraft.body = 'AI wrote this.';
  });

  it('carries the typed text into the full composer on Pop out', () => {
    const onPopOutReply = vi.fn();
    render(wrap(quickReply({ onPopOutReply })));
    openAndType('Half a thought');
    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }));
    expect(onPopOutReply).toHaveBeenCalledWith(message, 'Half a thought');
    expect(box()).not.toBeInTheDocument();
  });

  it('finds the reply again after moving to another message and back, without taking focus', () => {
    const { rerender } = render(wrap(quickReply()));
    openAndType('Coming back to this');
    // The reading pane remounts the box for each message.
    rerender(wrap(<div key="other">{quickReply({ target: { ...message, id: 7 } })}</div>));
    expect(box()).not.toBeInTheDocument();
    rerender(wrap(<div key="back">{quickReply()}</div>));
    expect(box()).toHaveValue('Coming back to this');
    expect(box()).not.toHaveFocus();
  });

  it('offers Undo when a typed reply is discarded', () => {
    render(wrap(quickReply()));
    openAndType('Do not lose me');
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(box()).not.toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith('Reply discarded', expect.anything());
    act(() => undoOfLastToast()());
    expect(box()).toHaveValue('Do not lose me');
  });

  it('closes an empty reply quietly', () => {
    render(wrap(quickReply()));
    fireEvent.click(screen.getByRole('button', { name: 'Reply inline' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(box()).not.toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();
  });

  it('lets the member undo an AI draft that replaced their text', () => {
    render(wrap(quickReply()));
    openAndType('My own words');
    const intents = screen.getByRole('group', { name: 'Quick reply intents' });
    fireEvent.click(within(intents).getAllByRole('button')[0]!);
    expect(box()).toHaveValue('AI wrote this.');
    expect(toast).toHaveBeenCalledWith('The AI draft replaced what you wrote', expect.anything());
    act(() => undoOfLastToast()());
    expect(box()).toHaveValue('My own words');
  });

  it('fills an empty reply from AI without a toast', () => {
    render(wrap(quickReply()));
    fireEvent.click(screen.getByRole('button', { name: 'Reply inline' }));
    const intents = screen.getByRole('group', { name: 'Quick reply intents' });
    fireEvent.click(within(intents).getAllByRole('button')[0]!);
    expect(box()).toHaveValue('AI wrote this.');
    expect(toast).not.toHaveBeenCalled();
  });
});

describe('withTypedBody', () => {
  it('puts typed text above the quote and leaves an untyped draft alone', () => {
    const draft = { to: 'a@example.com', body: '> quoted' };
    expect(withTypedBody(draft, 'Hi  \n')).toEqual({ to: 'a@example.com', body: 'Hi\n\n> quoted' });
    expect(withTypedBody(draft, '   ')).toBe(draft);
    expect(withTypedBody(draft, undefined)).toBe(draft);
    expect(withTypedBody({ body: '' }, 'Only mine')).toEqual({ body: 'Only mine' });
  });
});
