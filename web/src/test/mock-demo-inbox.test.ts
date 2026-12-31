import { describe, expect, it } from 'vitest';

import { MockMailboxStore } from '@/features/mailbox/server/mock-mailbox-store';

const viewer = { userId: 1, role: 'owner' as const };

function store(demoInbox: boolean) {
  return new MockMailboxStore({
    now: () => new Date('2026-12-19T10:00:00Z'),
    membershipOf: (_organization, userId) => (userId === 1 ? 11 : null),
    memberEmails: () => new Map([[1, 'owner@example.com']]),
    demoInbox,
  });
}

function createdId(mailboxes: MockMailboxStore, localPart = 'hello'): number {
  const created = mailboxes.create(1, viewer, {
    local_part: localPart,
    display_name: 'Hello',
    type: 'personal',
    owner_user_id: 1,
  });
  if (!created.ok) throw new Error(created.error);
  return created.mailbox.id;
}

describe('mock demo inbox', () => {
  it('keeps the single welcome message by default', () => {
    const mailboxes = store(false);
    const id = createdId(mailboxes);
    const page = mailboxes.listMessages(1, id, viewer, { placement: 'default' }, 1, 50);
    if (!page.ok) throw new Error(page.error);
    expect(page.value.items.map(item => item.subject)).toEqual(['Welcome to your mock mailbox']);
  });

  it('fills a new mailbox with labelled, partly read demo mail when enabled', () => {
    const mailboxes = store(true);
    const id = createdId(mailboxes);
    const page = mailboxes.listMessages(1, id, viewer, { placement: 'default' }, 1, 50);
    if (!page.ok) throw new Error(page.error);
    const items = page.value.items;
    expect(items).toHaveLength(6);
    expect(items[0]?.subject).toBe('Re: The autumn release');
    expect(items.every(item => item.direction === 'inbound')).toBe(true);
    expect(items.filter(item => !item.read)).toHaveLength(3);
    expect(items.filter(item => item.starred)).toHaveLength(1);
    // Newest first by id is also newest first by time.
    const times = items.map(item => Date.parse(item.created_at));
    expect([...times].sort((left, right) => right - left)).toEqual(times);

    const labels = mailboxes.labels(1, id, viewer);
    if (!labels.ok) throw new Error(labels.error);
    expect(labels.value.map(label => label.name).sort()).toEqual([
      'Billing',
      'Feedback',
      'Security',
      'Team',
    ]);

    const withFile = items.find(item => item.attachment_count === 1);
    if (!withFile) throw new Error('no attachment');
    const message = mailboxes.getMessage(1, id, withFile.id, viewer);
    if (!message.ok) throw new Error(message.error);
    const attachmentId = message.message.attachments[0]?.id ?? 0;
    const file = mailboxes.attachment(1, id, withFile.id, attachmentId, viewer);
    if (!file.ok) throw new Error(file.error);
    expect(file.filename).toBe('export-november.csv');
    expect(new TextDecoder().decode(file.content)).toContain('month,orders,revenue');

    // A later mailbox gets the welcome message only, so the unified inbox has no copies.
    const second = createdId(mailboxes, 'billing');
    const secondPage = mailboxes.listMessages(1, second, viewer, { placement: 'default' }, 1, 50);
    if (!secondPage.ok) throw new Error(secondPage.error);
    expect(secondPage.value.items.map(item => item.subject)).toEqual([
      'Welcome to your mock mailbox',
    ]);
  });
});
