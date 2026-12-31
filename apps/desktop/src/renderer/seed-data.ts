import type { CachedMailMessage } from '../shared/ipc-channels.ts';

export interface DesktopAccountConfig {
  id: string;
  email: string;
  displayName: string;
  workspace: 'personal' | 'work';
  providerId?: string;
  organizationId?: string;
  apiBaseUrl: string;
  unreadCount: number;
}

export const PRODUCTION_API_BASE = 'https://zmail.im';
export const LOCAL_DEV_API_BASE = 'http://127.0.0.1:8080';
export const DEFAULT_API_BASE = PRODUCTION_API_BASE;

export const INITIAL_ACCOUNTS: DesktopAccountConfig[] = [
  {
    id: 'acct-work-primary',
    email: 'alex@zmail.im',
    displayName: 'Alex (Work)',
    workspace: 'work',
    organizationId: 'org-zmail-hq',
    apiBaseUrl: PRODUCTION_API_BASE,
    unreadCount: 3,
  },
  {
    id: 'acct-personal-main',
    email: 'alex.personal@gmail.com',
    displayName: 'Alex (Personal)',
    workspace: 'personal',
    providerId: 'gmail',
    apiBaseUrl: PRODUCTION_API_BASE,
    unreadCount: 2,
  },
];

export const SEED_MESSAGES: CachedMailMessage[] = [
  {
    id: 1004,
    accountId: 'acct-personal-main',
    mailboxId: 2,
    threadId: 604,
    from: 'security@zmail.im',
    to: ['alex.personal@gmail.com'],
    cc: [],
    subject: '\u3010Zmail\u3011\u60a8\u7684\u767b\u5f55\u9a8c\u8bc1\u7801\uff1a849206',
    snippet: '\u60a8\u7684 Zmail \u5b89\u5168\u767b\u5f55\u9a8c\u8bc1\u7801\u4e3a 849206\uff0c5 \u5206\u949f\u5185\u6709\u6548\uff0c\u8bf7\u52ff\u6cc4\u9732\u7ed9\u4ed6\u4eba\u3002',
    bodyText: '\u60a8\u597d\uff01\u60a8\u6b63\u5728\u767b\u5f55 Zmail Desktop (2026 \u7248)\u3002\u60a8\u7684\u5b89\u5168\u9a8c\u8bc1\u7801\u4e3a 849206\uff0c\u8bf7\u5728 5 \u5206\u949f\u5185\u5b8c\u6210\u9a8c\u8bc1\u3002',
    read: false,
    starred: false,
    placement: 'default',
    attachmentCount: 0,
    createdAt: '2026-11-27T09:10:00Z',
  },
  {
    id: 1001,
    accountId: 'acct-work-primary',
    mailboxId: 1,
    threadId: 501,
    from: 'enterprise-sla@acme.io',
    to: ['alex@zmail.im'],
    cc: ['support@zmail.im'],
    subject: '[Urgent SLA] Enterprise Contract Sign-off Required Today',
    snippet: 'Please approve the Q4 enterprise mail gateway contract before 18:00 UTC.',
    bodyText:
      'Hi Alex, action required: please review and approve the Q4 enterprise mail gateway contract before 18:00 UTC today so onboarding stays within our 4h SLA.',
    read: false,
    starred: true,
    placement: 'default',
    attachmentCount: 1,
    createdAt: '2026-11-27T08:45:00Z',
  },
  {
    id: 1002,
    accountId: 'acct-work-primary',
    mailboxId: 1,
    threadId: 502,
    from: 'billing@cloudflare.com',
    to: ['alex@zmail.im'],
    cc: ['finance@zmail.im'],
    subject: 'Cloudflare Invoice #CF-99214 — $148.00 USD',
    snippet: 'Your monthly Cloudflare Workers & Email Routing invoice for $148.00 USD is ready.',
    bodyText:
      'Cloudflare billing statement for November 2026: Total amount due $148.00 USD for Email Routing and Edge Workers.',
    read: false,
    starred: false,
    placement: 'default',
    attachmentCount: 1,
    createdAt: '2026-11-27T07:20:00Z',
  },
  {
    id: 1003,
    accountId: 'acct-work-primary',
    mailboxId: 1,
    threadId: 503,
    from: 'release-bot@zmail.im',
    to: ['alex@zmail.im'],
    cc: [],
    subject: 'Weekly Engineering Digest & CI Newsletter',
    snippet: 'Automated weekly build summary. Click to unsubscribe from CI notifications.',
    bodyText:
      'Automated weekly digest: 42 PRs merged across Go /v1 and Electron Desktop. Unsubscribe anytime in notification settings.',
    read: false,
    starred: false,
    placement: 'default',
    attachmentCount: 0,
    createdAt: '2026-11-27T06:00:00Z',
  },
  {
    id: 2001,
    accountId: 'acct-personal-main',
    mailboxId: 2,
    threadId: 601,
    from: 'receipts@icloud.example',
    to: ['alex.personal@gmail.com'],
    cc: [],
    subject: 'Apple iCloud+ Monthly Storage Receipt — ¥68.00',
    snippet: 'Your 2TB encrypted backup subscription receipt for ¥68.00.',
    bodyText: 'Your monthly iCloud+ 2TB storage plan renewed for ¥68.00. No action needed.',
    read: false,
    starred: false,
    placement: 'default',
    attachmentCount: 1,
    createdAt: '2026-11-26T15:05:00Z',
  },
];
