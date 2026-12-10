import { describe, expect, it } from 'vitest';

import { extractMeetingLink } from '@/features/mailbox/utils/meeting-link';

describe('extractMeetingLink', () => {
  it('finds a Zoom join link in plain text and drops trailing punctuation', () => {
    const text = 'Join here: https://us02web.zoom.us/j/81234567890?pwd=abc.\nSee you then.';
    expect(extractMeetingLink(text, '')).toEqual({
      provider: 'Zoom',
      url: 'https://us02web.zoom.us/j/81234567890?pwd=abc',
    });
  });

  it('finds a Google Meet link in HTML', () => {
    const html =
      '<p>Agenda</p><a href="https://meet.google.com/abc-defg-hij">Join with Google Meet</a>';
    expect(extractMeetingLink('', html)).toEqual({
      provider: 'Google Meet',
      url: 'https://meet.google.com/abc-defg-hij',
    });
  });

  it('finds a Teams join link', () => {
    const text = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=y';
    expect(extractMeetingLink(text, '')?.provider).toBe('Microsoft Teams');
  });

  it('finds Tencent Meeting and Feishu links', () => {
    expect(extractMeetingLink('https://meeting.tencent.com/dm/AbC123', '')?.provider).toBe(
      'Tencent Meeting'
    );
    expect(extractMeetingLink('https://vc.feishu.cn/j/123456789', '')?.provider).toBe('Feishu');
  });

  it('ignores marketing pages of the same services', () => {
    const text = 'Try https://zoom.us/pricing or https://meet.google.com/ today.';
    expect(extractMeetingLink(text, '')).toBeNull();
  });

  it('ignores http links', () => {
    expect(extractMeetingLink('http://zoom.us/j/123', '')).toBeNull();
  });

  it('returns null without a meeting link', () => {
    expect(extractMeetingLink('Lunch at noon?', '<p>Lunch</p>')).toBeNull();
  });
});
