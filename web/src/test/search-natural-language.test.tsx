import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { InboxSearchBar } from '@/features/mailbox/components/inbox-search-bar';
import { parseSearchOperators } from '@/features/mailbox/utils/search-query-parser';
import { messages } from '@/i18n/modules';

function renderWithProviders(ui: ReactNode) {
  return render(
    <NextIntlClientProvider
      locale="en-US"
      timeZone="UTC"
      messages={messages as unknown as AbstractIntlMessages}
    >
      {ui}
    </NextIntlClientProvider>
  );
}

// The API matches `q` as one substring over subject and addresses, so plain words that describe a
// filter must become that filter instead of staying in the query.
describe('parseSearchOperators natural language', () => {
  it('turns plain English filter phrases into filters and keeps the keyword', () => {
    expect(parseSearchOperators('unread from stripe last week')).toEqual({
      cleanQuery: 'stripe',
      unread: true,
      dateRange: 'week',
    });
    expect(parseSearchOperators('invoices with attachments this month')).toEqual({
      cleanQuery: 'invoices',
      attachments: true,
      dateRange: 'month',
    });
    expect(parseSearchOperators('Unread emails from Acme in the past year')).toEqual({
      cleanQuery: 'Acme',
      unread: true,
      dateRange: 'year',
    });
    expect(parseSearchOperators('receipts today')).toEqual({
      cleanQuery: 'receipts',
      dateRange: 'week',
    });
  });

  it('keeps the widest date range when several are named', () => {
    expect(parseSearchOperators('this week or this month report')).toMatchObject({
      dateRange: 'month',
    });
  });

  it('understands Chinese filter phrases without spaces', () => {
    // "unread", "has attachment", "this week", "from", "mail" in Chinese.
    expect(
      parseSearchOperators(
        '\u672a\u8bfb\u7684 \u6709\u9644\u4ef6 \u672c\u5468 \u6765\u81ea stripe \u7684\u90ae\u4ef6'
      )
    ).toEqual({
      cleanQuery: 'stripe',
      unread: true,
      attachments: true,
      dateRange: 'week',
    });
  });

  it('reads the field and age operators of Gmail', () => {
    expect(parseSearchOperators('from:stripe')).toEqual({ cleanQuery: 'stripe' });
    expect(parseSearchOperators('subject:"May invoice" newer_than:3d')).toEqual({
      cleanQuery: 'May invoice',
      dateRange: 'week',
    });
    expect(parseSearchOperators('newer_than:2m to:ann@example.com')).toEqual({
      cleanQuery: 'ann@example.com',
      dateRange: 'year',
    });
    expect(parseSearchOperators('newer_than:3y')).toEqual({ cleanQuery: 'newer_than:3y' });
  });

  it('leaves quoted text and words inside other tokens alone', () => {
    expect(parseSearchOperators('"last week in review"')).toEqual({
      cleanQuery: 'last week in review',
    });
    expect(parseSearchOperators('unreadable newsletter')).toEqual({
      cleanQuery: 'unreadable newsletter',
    });
    expect(parseSearchOperators('mail')).toEqual({ cleanQuery: 'mail' });
    expect(parseSearchOperators('unread "mail" from ops')).toEqual({
      cleanQuery: 'mail ops',
      unread: true,
    });
    // "unread mail of stripe" written without spaces.
    expect(parseSearchOperators('\u672a\u8bfbstripe\u7684\u90ae\u4ef6')).toEqual({
      cleanQuery: 'stripe',
      unread: true,
    });
    expect(parseSearchOperators('from')).toEqual({ cleanQuery: 'from' });
  });
});

describe('InboxSearchBar natural language', () => {
  it('applies detected filters on submit and leaves only the keyword in the field', async () => {
    const onSearch = vi.fn();
    const onUnreadChange = vi.fn();
    const onDateRangeChange = vi.fn();

    renderWithProviders(
      <InboxSearchBar
        q=""
        onSearch={onSearch}
        unread={false}
        onUnreadChange={onUnreadChange}
        onAttachmentsChange={vi.fn()}
        onDateRangeChange={onDateRangeChange}
      />
    );

    const input = screen.getByRole('searchbox', { name: 'Search all mail' });
    fireEvent.change(input, { target: { value: 'unread from stripe last week' } });
    fireEvent.submit(input);

    await waitFor(() => expect(onSearch).toHaveBeenCalledWith('stripe'));
    expect(onUnreadChange).toHaveBeenCalledWith(true);
    expect(onDateRangeChange).toHaveBeenCalledWith('week');
    expect(onSearch).toHaveBeenCalledWith('stripe');
    expect(input).toHaveValue('stripe');
  });
});
