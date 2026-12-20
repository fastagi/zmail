import { render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import PersonalNav from '@/features/mailbox/components/personal-nav';
import { messages } from '@/i18n/modules';

const state = vi.hoisted(() => ({
  pathname: '/console/mailboxes',
  search: '',
  mailboxes: [] as unknown[],
}));

vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('@/features/mailbox/hooks/use-mailbox', () => ({
  useMailboxes: () => ({ data: state.mailboxes }),
}));
vi.mock('@/features/mailbox/hooks/use-inbox', () => ({
  useInboxTimezone: () => ({ zone: 'UTC', ready: true }),
  useInboxCounts: () => ({
    data: {
      views: { all_unread: 4, today: 2, today_unread: 1, pending: 1, sent_waiting: 0, snoozed: 0 },
      mailboxes: [{ mailbox_id: 8, unread: 3 }],
    },
  }),
}));
vi.mock('@/features/mailbox/hooks/use-mail-drafts', () => ({
  useMailDrafts: () => ({ data: [{ id: 1 }] }),
}));

const account = (id: number, address: string, view = true) => ({
  id,
  address,
  type: 'personal',
  origin: 'connected',
  access: { view, send: true },
});

function renderNav() {
  render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      <PersonalNav organizationId={1} />
    </NextIntlClientProvider>
  );
}

describe('personal menu', () => {
  beforeEach(() => {
    state.pathname = '/console/mailboxes';
    state.search = 'org=1';
    state.mailboxes = [account(8, 'ada@mail.example'), account(9, 'hidden@mail.example', false)];
  });

  it('addresses every view of the one inbox, with its counts', () => {
    renderNav();
    const href = (name: string | RegExp) =>
      screen.getByRole('link', { name }).getAttribute('href') ?? '';

    expect(href('Inbox: 4 unread')).toBe('/console/mailboxes?org=1');
    expect(href(/^Starred/u)).toBe('/console/mailboxes?org=1&view=pending');
    expect(href('Snoozed')).toBe('/console/mailboxes?org=1&view=snoozed');
    expect(href('Archive')).toBe('/console/mailboxes?org=1&view=archive');
    expect(href('Compose')).toBe('/console/mailboxes?org=1&compose=new');
    expect(href(/^Drafts/u)).toBe('/console/mailboxes?org=1&compose=drafts');
    expect(screen.getByRole('link', { name: 'Inbox: 4 unread' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });

  it('lists the accounts the person reads and marks the open one instead of the inbox', () => {
    state.search = 'org=1&box=8';
    renderNav();
    const accounts = screen.getByRole('group', { name: 'Your accounts' });

    expect(
      within(accounts).getByRole('link', { name: 'ada@mail.example: 3 unread' })
    ).toHaveAttribute('aria-current', 'page');
    expect(within(accounts).queryByText('hidden@mail.example')).toBeNull();
    expect(screen.getByRole('link', { name: 'Inbox: 4 unread' })).not.toHaveAttribute(
      'aria-current'
    );
    expect(within(accounts).getByRole('link', { name: 'Manage accounts' })).toHaveAttribute(
      'href',
      '/console/accounts?org=1'
    );
  });
});
