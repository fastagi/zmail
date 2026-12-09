#!/usr/bin/env node
/**
 * Delivers a small set of demo messages to a mailbox of the local `make dev` stack, so the reading
 * features can be seen with real mail: a sign-in code, an invoice with attachments, a newsletter
 * with an unsubscribe link, and a long thread.
 *
 * Usage: node scripts/dev-demo-mail.mjs [recipient]   (default hello@mail.localhost)
 *
 * Local development only: it signs with MAILBOX_INBOUND_SECRET (the local-only value `make dev`
 * exports, unless set) and refuses any API that is not on this machine.
 */
import { createHmac, randomUUID } from 'node:crypto';

const recipient = (process.argv[2] ?? 'hello@mail.localhost').toLowerCase();
const api = process.env.ZMAIL_API_URL ?? `http://127.0.0.1:${process.env.FASTBUILD_API_PORT ?? '8025'}`;
const secret =
  process.env.MAILBOX_INBOUND_SECRET ?? 'zmail-local-only-mailbox-inbound-secret-0123456789';

const host = new URL(api).hostname;
if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
  console.error(`Refusing to send demo mail to ${api}: local development only.`);
  process.exit(1);
}

const domain = 'demo.example';
let clock = Date.now() - 6 * 60 * 60 * 1000;
const nextDate = () => new Date((clock += 7 * 60 * 1000)).toUTCString();

function message({ from, subject, text, html, attachments = [], id, inReplyTo, references }) {
  const messageId = id ?? `<${randomUUID()}@${domain}>`;
  const boundary = `b-${randomUUID()}`;
  const alt = `a-${randomUUID()}`;
  const head = [
    `From: ${from}`,
    `To: ${recipient}`,
    `Subject: ${subject}`,
    `Date: ${nextDate()}`,
    `Message-ID: ${messageId}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`] : []),
    ...(references ? [`References: ${references}`] : []),
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];
  const parts = [
    `--${boundary}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    '',
    `--${alt}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text).toString('base64'),
    ...(html
      ? [
          `--${alt}`,
          'Content-Type: text/html; charset=utf-8',
          'Content-Transfer-Encoding: base64',
          '',
          Buffer.from(html).toString('base64'),
        ]
      : []),
    `--${alt}--`,
    ...attachments.flatMap(file => [
      `--${boundary}`,
      `Content-Type: ${file.type}; name="${file.name}"`,
      `Content-Disposition: attachment; filename="${file.name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(file.body).toString('base64'),
    ]),
    `--${boundary}--`,
    '',
  ];
  return { messageId, raw: [...head, '', ...parts].join('\r\n') };
}

async function deliver({ raw }, label) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', secret).update(`${t}.${recipient}.${raw}`).digest('hex');
  const response = await fetch(`${api}/v1/inbound-mail-messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'message/rfc822',
      'X-Mailbox-Recipient': recipient,
      'X-Mailbox-Signature': `t=${t},v1=${v1}`,
    },
    body: raw,
  });
  const body = await response.text();
  console.log(`${response.ok ? 'ok ' : 'ERR'} ${response.status} ${label}${response.ok ? '' : ` ${body}`}`);
  if (!response.ok) process.exitCode = 1;
}

const demo = [
  [
    'sign-in code',
    message({
      from: 'Acme Cloud <security@acme-cloud.example>',
      subject: 'Your Acme Cloud sign-in code',
      text: 'Hi,\n\nYour verification code is 482913. It expires in 10 minutes.\n\nIf you did not try to sign in, you can ignore this message.\n\nAcme Cloud',
    }),
  ],
  [
    'invoice with attachments',
    message({
      from: 'Northwind Billing <billing@northwind.example>',
      subject: 'Invoice #2041 from Northwind',
      text: 'Hello,\n\nPlease find invoice #2041 attached. Your total is $4,821.00, due Friday, Dec 12.\nThe usage breakdown is in the spreadsheet.\n\nThanks,\nNorthwind Billing',
      attachments: [
        { name: 'invoice-2041.pdf', type: 'application/pdf', body: '%PDF-1.4\n% demo invoice\n' },
        {
          name: 'usage-breakdown.xlsx',
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          body: 'demo spreadsheet',
        },
      ],
    }),
  ],
  [
    'meeting invite',
    message({
      from: 'Maya Chen <maya@demo.example>',
      subject: 'Design review, Thursday 3pm',
      text: 'Hi team,\n\nDesign review on Thursday at 3pm.\nJoin: https://meet.google.com/abc-defg-hij\n\nMaya',
    }),
  ],
  [
    'newsletter',
    message({
      from: 'Product Weekly <news@productweekly.example>',
      subject: 'This week in product: 5 launches worth a look',
      text: 'This week in product.\n\n1. Faster search\n2. Shared drafts\n\nUnsubscribe: https://productweekly.example/unsubscribe?u=demo',
      html: '<h1>This week in product</h1><p>Five launches worth a look.</p><ol><li>Faster search</li><li>Shared drafts</li></ol><p style="color:#888">You get this because you subscribed. <a href="https://productweekly.example/unsubscribe?u=demo">Unsubscribe</a></p>',
    }),
  ],
];

// A six-message thread, so the middle folds.
const names = ['Maya Chen', 'Leo Park', 'Maya Chen', 'Priya Shah', 'Leo Park', 'Maya Chen'];
const lines = [
  'Kicking off the launch plan. Draft timeline attached in the doc.',
  'Looks good. Can we move the beta to the 15th?',
  'The 15th works. Priya, can design hit that?',
  'Yes, final assets by the 12th.',
  'Great. I will update the press kit.',
  'Thanks all. Final review is due Friday, Dec 12.',
];
let first;
let previous;
const thread = names.map((name, index) => {
  const sent = message({
    from: `${name} <${name.split(' ')[0].toLowerCase()}@${domain}>`,
    subject: index === 0 ? 'Launch plan' : 'Re: Launch plan',
    text: lines[index],
    inReplyTo: previous,
    references: first ? [first, previous].filter(Boolean).join(' ') : undefined,
  });
  first ??= sent.messageId;
  previous = sent.messageId;
  return [`thread ${index + 1}/6`, sent];
});

for (const [label, item] of [...demo, ...thread]) await deliver(item, label);
