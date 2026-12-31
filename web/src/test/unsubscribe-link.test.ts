import { describe, expect, it } from 'vitest';

import { extractUnsubscribeLink } from '@/features/mailbox/utils/unsubscribe-link';

describe('extractUnsubscribeLink', () => {
  it('finds the link whose text says unsubscribe', () => {
    const html =
      '<p>News</p><a href="https://example.com/read">Read more</a><a href="https://example.com/u?id=1">Unsubscribe</a>';
    expect(extractUnsubscribeLink('', html)).toBe('https://example.com/u?id=1');
  });

  it('finds a link whose address names unsubscribing', () => {
    const html = '<a href="https://list.example.com/unsubscribe/abc">Manage</a>';
    expect(extractUnsubscribeLink('', html)).toBe('https://list.example.com/unsubscribe/abc');
  });

  it('finds the first URL after the word in plain text', () => {
    const text =
      'Thanks for reading.\nTo unsubscribe, visit https://example.com/leave?u=9 anytime.';
    expect(extractUnsubscribeLink(text, '')).toBe('https://example.com/leave?u=9');
  });

  it('reads the Chinese word', () => {
    const html = '<a href="https://example.cn/x">\u9000\u8ba2</a>';
    expect(extractUnsubscribeLink('', html)).toBe('https://example.cn/x');
  });

  it.each([
    ['', '<a href="javascript:alert(1)">Unsubscribe</a>'],
    ['Unsubscribe anytime by replying STOP.', ''],
    ['Hello there', '<a href="https://example.com">Hi</a>'],
  ])('finds nothing in %#', (text, html) => {
    expect(extractUnsubscribeLink(text, html)).toBeNull();
  });
});
