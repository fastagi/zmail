import type { MailLabel, MailLabelColor } from '@/features/mailbox/types';
import type { MockMailboxState } from '@/features/mailbox/server/mock-store/state';
import type { MailboxState, MailboxViewer } from '@/features/mailbox/server/mock-store/types';

const HOUR_MILLISECONDS = 60 * 60 * 1_000;

interface DemoMessage {
  hoursAgo: number;
  from: { address: string; name: string };
  subject: string;
  body: string;
  label?: string;
  read?: boolean;
  starred?: boolean;
  attachment?: { filename: string; contentType: string; content: string };
}

const DEMO_LABELS: { name: string; color: MailLabelColor }[] = [
  { name: 'Billing', color: 'orange' },
  { name: 'Feedback', color: 'blue' },
  { name: 'Security', color: 'red' },
  { name: 'Team', color: 'green' },
];

/** Oldest first, so ids rise with time as stored mail does. */
const DEMO_MESSAGES: DemoMessage[] = [
  {
    hoursAgo: 52,
    from: { address: 'support@atlas.example', name: 'Atlas Support' },
    subject: 'Your export is ready',
    body: 'The CSV you requested is attached to this message.',
    label: 'Billing',
    read: true,
    attachment: {
      filename: 'export-november.csv',
      contentType: 'text/csv',
      content: 'month,orders,revenue\n2026-11,1280,48210\n',
    },
  },
  {
    hoursAgo: 49,
    from: { address: 'morgan@team.example', name: 'Morgan Lee' },
    subject: 'Broadcast schedule',
    body: 'Let’s stage the update to 10% first, then everyone.',
    label: 'Team',
    read: true,
  },
  {
    hoursAgo: 5,
    from: { address: 'security@code.example', name: 'Code Host' },
    subject: 'New sign-in to your account',
    body: 'A new device signed in from Berlin, Germany. If this was you, no action is needed.',
    label: 'Security',
    read: true,
  },
  {
    hoursAgo: 3,
    from: { address: 'riley@team.example', name: 'Riley Chen' },
    subject: 'Onboarding checklist',
    body: 'I finished the DNS step; the records look green now. Next up is the sending test.',
    label: 'Team',
  },
  {
    hoursAgo: 2,
    from: { address: 'billing@payments.example', name: 'Payments' },
    subject: 'Your November invoice is ready',
    body: 'Invoice #4421 for Atlas Inc. is now available to download.',
    label: 'Billing',
  },
  {
    hoursAgo: 0.5,
    from: { address: 'maya@atlas.example', name: 'Maya Chen' },
    subject: 'Re: The autumn release',
    body: 'Love the new reports. Can I export last month’s numbers? We need them for Thursday’s board review, ideally as a CSV.\n\nThanks, Maya',
    label: 'Feedback',
    starred: true,
  },
];

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * Fills a new mock mailbox with a handful of inbound demo messages, labels, a read state, and one
 * attachment, so a local inbox looks like a used one. Development only: `MOCK_DEMO_INBOX=true`.
 */
export function seedDemoInbox(
  ctx: MockMailboxState,
  state: MailboxState,
  viewer: MailboxViewer
): void {
  const now = ctx.dependencies.now().getTime();
  const labelIds = new Map<string, number>();
  for (const { name, color } of DEMO_LABELS) {
    const label: MailLabel = { id: ctx.nextLabelId++, name, color, created_at: ctx.timestamp() };
    state.labels.set(label.id, label);
    labelIds.set(name, label.id);
  }
  for (const demo of DEMO_MESSAGES) {
    const base = ctx.welcomeMessage(state.mailbox);
    const createdAt = new Date(now - demo.hoursAgo * HOUR_MILLISECONDS).toISOString();
    const labelId = demo.label === undefined ? undefined : labelIds.get(demo.label);
    const attachments = [];
    if (demo.attachment) {
      const id = ctx.nextAttachmentId++;
      const content = new TextEncoder().encode(demo.attachment.content);
      state.files.set(base.id, new Map([[id, { filename: demo.attachment.filename, content }]]));
      attachments.push({
        id,
        filename: demo.attachment.filename,
        content_type: demo.attachment.contentType,
        size: content.byteLength,
      });
    }
    ctx.store(state, {
      ...base,
      from: demo.from,
      subject: demo.subject,
      created_at: createdAt,
      text_body: demo.body,
      html_body: demo.body
        .split('\n\n')
        .map(paragraph => `<p>${escapeHtml(paragraph).replaceAll('\n', '<br>')}</p>`)
        .join(''),
      label_ids: labelId === undefined ? [] : [labelId],
      attachment_count: attachments.length,
      attachments,
    });
    if (demo.read) state.reads.set(base.id, new Set([viewer.userId]));
    if (demo.starred) state.stars.set(base.id, new Set([viewer.userId]));
  }
}
