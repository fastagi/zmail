import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import { useInboxMessages } from '@/features/mailbox/hooks/use-inbox';
import { mailboxService } from '@/features/mailbox/services/mailbox-service';
import type { InboxFilters, InboxItem, InboxPage } from '@/features/mailbox/types';

const filters: InboxFilters = { view: 'all', tz: 'UTC' };

function row(id: number, read = false): InboxItem {
  return { id, mailbox_id: 1, subject: `Message ${id}`, read } as InboxItem;
}

function page(items: InboxItem[], next: string | null): InboxPage {
  return { items, meta: { per_page: 2, has_more: next !== null, next_cursor: next } };
}

describe('useInboxMessages polling', () => {
  let firstPage: InboxItem[];
  let listInbox: MockInstance<typeof mailboxService.listInbox>;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    firstPage = [row(1), row(2)];
    listInbox = vi
      .spyOn(mailboxService, 'listInbox')
      .mockImplementation(async (_org, _filters, cursor) =>
        cursor === 'c2' ? page([row(3), row(4)], null) : page(firstPage, 'c2')
      );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function renderInbox() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return renderHook(() => useInboxMessages(10, filters), { wrapper });
  }

  const cursors = () => listInbox.mock.calls.map(call => call[2] as string | undefined);

  it('polls only the first page once more pages are loaded', async () => {
    const { result } = renderInbox();
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    listInbox.mockClear();

    await act(() => vi.advanceTimersByTimeAsync(16_000));
    // Three 5-second ticks: the first page each time, never the second page again.
    expect(cursors().length).toBeGreaterThanOrEqual(3);
    expect(cursors().every(cursor => cursor === undefined)).toBe(true);
  });

  it('refetches every loaded page when the polled first page changed', async () => {
    const { result } = renderInbox();
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    listInbox.mockClear();

    firstPage = [row(5), row(1, true)];
    await act(() => vi.advanceTimersByTimeAsync(6_000));

    await waitFor(() => expect(cursors()).toContain('c2'));
    expect(result.current.data?.pages[0]?.items.map(item => item.id)).toEqual([5, 1]);
    expect(result.current.data?.pages).toHaveLength(2);
  });

  it('loads the first rows ahead of the click, a thread as a thread, and only once', async () => {
    const message = vi.spyOn(mailboxService, 'message').mockResolvedValue({} as never);
    const getThread = vi.spyOn(mailboxService, 'getThread').mockResolvedValue({} as never);
    firstPage = [row(1), { ...row(2), thread: { unread: false }, thread_id: 9 } as InboxItem];
    const { result } = renderInbox();
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));

    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(message).toHaveBeenCalledWith(10, 1, 1);
    expect(getThread).toHaveBeenCalledWith(10, 1, 9);

    // Later polls answer the same rows: nothing is asked for again.
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(message).toHaveBeenCalledTimes(1);
    expect(getThread).toHaveBeenCalledTimes(1);
  });

  it('keeps polling the single loaded page as before', async () => {
    const { result } = renderInbox();
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    listInbox.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(cursors().length).toBeGreaterThanOrEqual(2);
    expect(cursors().every(cursor => cursor === undefined)).toBe(true);
  });
});
