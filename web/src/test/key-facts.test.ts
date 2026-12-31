import { describe, expect, it } from 'vitest';

import { extractKeyFacts } from '@/features/mailbox/utils/key-facts';

describe('extractKeyFacts', () => {
  it('finds the amount and the due date of an invoice', () => {
    expect(
      extractKeyFacts('Invoice #2041', 'Your total is $4,821.00, due Friday, Dec 12. Thanks!')
    ).toEqual({ amounts: ['$4,821.00'], due: 'Friday, Dec 12' });
  });

  it('reads Chinese amounts and deadlines', () => {
    expect(extractKeyFacts('报销提醒', '本次报销 1,200 元，请于12月15日前提交发票。')).toEqual({
      amounts: ['1,200 元'],
      due: '12月15日前',
    });
  });

  it.each([
    ['Please send the deck by tomorrow.', 'tomorrow'],
    ['Deadline: 2026-12-20 for all submissions.', '2026-12-20'],
    ['The offer expires on 3rd January 2027.', '3rd January 2027'],
    ['截止时间：下周五', '下周五'],
  ])('finds the due date in "%s"', (text, due) => {
    expect(extractKeyFacts('Note', text)?.due).toBe(due);
  });

  it('keeps at most two distinct amounts', () => {
    expect(
      extractKeyFacts('Order', 'Subtotal $40.00, shipping $5.00, total $45.00, again $40.00.')
        ?.amounts
    ).toEqual(['$40.00', '$5.00']);
  });

  it.each([
    ['Lunch', 'Want to grab lunch? I can come by after 2.'],
    ['Report', 'We closed 1,234 tickets last month and 98% were solved by the team.'],
    ['Hi', 'Sent by Maya from her phone.'],
  ])('finds nothing in "%s"', (subject, text) => {
    expect(extractKeyFacts(subject, text)).toBeNull();
  });
});
