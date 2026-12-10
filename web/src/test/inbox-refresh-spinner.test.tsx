import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InboxListHeader } from '@/features/mailbox/components/inbox-list';
import { messages } from '@/i18n/modules';

function Header({ refreshing, onRefresh }: { refreshing: boolean; onRefresh: () => void }) {
  return (
    <InboxListHeader
      title="Inbox"
      mailboxSelected={false}
      unread={false}
      onUnreadChange={vi.fn()}
      q=""
      onSearch={vi.fn()}
      onRefresh={onRefresh}
      refreshing={refreshing}
    />
  );
}

function renderHeader(refreshing: boolean, onRefresh = vi.fn()) {
  const client = new QueryClient();
  const wrap = (ui: React.ReactNode) => (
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
  const view = render(wrap(<Header refreshing={refreshing} onRefresh={onRefresh} />));
  return {
    onRefresh,
    rerender: (next: boolean) =>
      view.rerender(wrap(<Header refreshing={next} onRefresh={onRefresh} />)),
  };
}

const button = () => screen.getByRole('button', { name: 'Refresh mailbox' });
const spinning = () =>
  button().querySelector('svg')!.classList.contains('motion-safe:animate-spin');

describe('InboxListHeader refresh button', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('stays still and clickable during a background poll', () => {
    renderHeader(true);
    expect(spinning()).toBe(false);
    expect(button()).toBeEnabled();
    expect(button()).not.toHaveAttribute('aria-busy', 'true');
  });

  it('spins for an asked refresh until its fetch ends', () => {
    const view = renderHeader(false);
    fireEvent.click(button());
    expect(view.onRefresh).toHaveBeenCalledTimes(1);
    expect(spinning()).toBe(true);
    expect(button()).toBeDisabled();
    view.rerender(true);
    act(() => vi.advanceTimersByTime(5000));
    expect(spinning()).toBe(true);
    view.rerender(false);
    act(() => vi.advanceTimersByTime(0));
    expect(spinning()).toBe(false);
    expect(button()).toBeEnabled();
  });

  it('spins briefly when the asked refresh needed no fetch', () => {
    renderHeader(false);
    fireEvent.click(button());
    expect(spinning()).toBe(true);
    act(() => vi.advanceTimersByTime(600));
    expect(spinning()).toBe(false);
  });
});
