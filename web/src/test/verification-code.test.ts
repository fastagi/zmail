import { describe, expect, it } from 'vitest';

import { extractVerificationCode } from '@/features/mailbox/utils/verification-code';

describe('extractVerificationCode', () => {
  it.each([
    ['Your Acme code', 'Your verification code is 482913. It expires in 10 minutes.', '482913'],
    ['Sign in', '482913 is your one-time code.', '482913'],
    ['登录验证', '您的验证码为 735102，5 分钟内有效。', '735102'],
    ['Security check', 'Enter this code: 123-456', '123456'],
    ['Confirm', 'Your passcode: G7K2QX', 'G7K2QX'],
    ['OTP', 'OTP 4821', '4821'],
  ])('finds the code in "%s"', (subject, text, code) => {
    expect(extractVerificationCode(subject, text, null)).toBe(code);
  });

  it('reads the code from HTML when there is no plain text', () => {
    const html = '<p>Your code:</p><p><strong>905517</strong></p><style>.x{}</style>';
    expect(extractVerificationCode('Sign in', null, html)).toBe('905517');
  });

  it.each([
    ['Invoice', 'Invoice 2024 total $4,821.00 due Friday.'],
    [
      'Meeting',
      'Zip code 94107, see you at 1530 tomorrow? Call 13812345678.'.replace('1530', '15:30'),
    ],
    ['Report', 'Last month we closed 1234 tickets.'],
    ['Your code', 'Thanks for signing up in 2025.'],
    ['Sale', 'Use promo code SAVE20 at checkout.'],
  ])('finds nothing in "%s"', (subject, text) => {
    expect(extractVerificationCode(subject, text, null)).toBeNull();
  });
});
