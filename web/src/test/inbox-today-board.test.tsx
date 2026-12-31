import { fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { InboxTodayBoard } from '@/features/mailbox/components/inbox/inbox-today-board';
import type { InboxFilters, InboxItem } from '@/features/mailbox/types';
import { messages } from '@/i18n/modules';

const state = vi.hoisted(() => ({
  rows: {} as Record<string, unknown[]>,
  more: {} as Record<string, boolean>,
  mark: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/features/mailbox/hooks/use-inbox', () => ({
  useInboxMessages: (_organizationId: number, filters: InboxFilters) => {
    const key = (filters.triage ?? []).join(',');
    return {
      data: { pages: [{ items: state.rows[key] ?? [] }] },
      hasNextPage: state.more[key] ?? false,
      isPending: false,
      error: null,
    };
  },
  useUpdateInboxMessages: () => ({ mutate: state.mark, isPending: false }),
}));

const NOW = Date.parse('2026-12-22T12:00:00Z');

function row(id: number, overrides: Partial<InboxItem> & { hoursAgo?: number } = {}): InboxItem {
  const { hoursAgo = 1, ...rest } = overrides;
  return {
    id,
    mailbox_id: 7,
    mailbox_address: 'sales@acme.test',
    direction: 'inbound',
    from: { name: `Sender ${id}`, address: `s${id}@example.test` },
    subject: `Subject ${id}`,
    read: false,
    created_at: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
    snippet: '',
    triage: { category: 'reply', reason: `Reason ${id}`, due_at: null, source: 'ai' },
    ...rest,
  } as InboxItem;
}

function renderBoard(onOpen = vi.fn(), onAsk = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      <InboxTodayBoard organizationId={1} timeZone="UTC" onOpen={onOpen} onAsk={onAsk} />
    </NextIntlClientProvider>
  );
  return { onOpen, onAsk };
}

describe('InboxTodayBoard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    state.rows = {};
    state.more = {};
    state.mark.mockReset();
  });

  it('lists mail waiting for a reply longest first and opens it', () => {
    state.rows['reply,review'] = [row(1, { hoursAgo: 2 }), row(2, { hoursAgo: 30 })];
    const { onOpen, onAsk } = renderBoard();

    const rows = document.querySelectorAll('[data-today-reply]');
    expect(rows[0]).toHaveTextContent('Subject 2');
    expect(rows[1]).toHaveTextContent('Subject 1');
    expect(screen.getByText('1 waiting over a day')).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText('Reason 2')).toBeInTheDocument();

    fireEvent.click(within(rows[0] as HTMLElement).getByRole('button', { name: 'Reply' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));
    fireEvent.click(screen.getByRole('button', { name: /Ask your mail/ }));
    expect(onAsk).toHaveBeenCalled();
  });

  it('orders deadlines by date and counts each list, with "+" for more pages', () => {
    state.rows.deadline = [
      row(3, {
        triage: {
          category: 'deadline',
          reason: 'Sign contract',
          due_at: '2026-12-27T00:00:00Z',
          source: 'ai',
        },
      }),
      row(4, {
        triage: {
          category: 'deadline',
          reason: 'Send quote',
          due_at: '2026-12-24T00:00:00Z',
          source: 'ai',
        },
      }),
    ];
    state.rows.fyi = [row(5, { read: true })];
    state.more.fyi = true;
    renderBoard();

    const due = screen.getByRole('region', { name: 'Has a deadline' });
    const items = within(due).getAllByRole('button');
    expect(items[0]).toHaveTextContent('Send quote');
    expect(items[1]).toHaveTextContent('Sign contract');
    const stats = document.querySelectorAll('[data-today-stat]');
    expect(stats[1]).toHaveTextContent('2');
    expect(stats[2]).toHaveTextContent('1+');
    expect(screen.getByText('Nothing is waiting for your reply.')).toBeInTheDocument();
    // Everything for information is already read: nothing to mark.
    expect(screen.queryByRole('button', { name: 'Mark all read' })).not.toBeInTheDocument();
  });

  it('marks unread mail for information as read, one call per mailbox', () => {
    state.rows.fyi = [row(6), row(7, { mailbox_id: 8 }), row(8, { read: true })];
    renderBoard();

    expect(screen.getByText(/From Sender 6, Sender 7, Sender 8/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(state.mark).toHaveBeenCalledTimes(2);
    expect(state.mark).toHaveBeenCalledWith(
      { mailboxId: 7, message_ids: [6], read: true },
      expect.anything()
    );
    expect(state.mark).toHaveBeenCalledWith(
      { mailboxId: 8, message_ids: [7], read: true },
      expect.anything()
    );
  });
});
