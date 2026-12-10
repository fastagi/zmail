import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createSecretClipboardGuard,
  extractVerificationCode,
  findLatestUnreadOtp,
  maskVerificationCode,
} from '../src/main/otp-extractor.ts';
import {
  buildExecutiveTrayMenuTemplate,
  formatExecutiveTrayStatus,
  registerSpotlightShortcuts,
} from '../src/main/tray-and-shortcuts.ts';
import { createPreloadBridge } from '../src/preload/bridge-factory.ts';
import {
  PRODUCTION_API_BASE,
  buildLocalBriefing,
  fetchMailBriefingOnV1,
  loginWithPasswordOnV1,
  runLocalAiMailChat,
  sendAiMailChatOnV1,
  subscribeSyncFeedSSE,
  syncInboxFromV1,
  type DesktopAccountConfig,
} from '../src/renderer/api.ts';
import { IPC_CHANNELS, type CachedMailMessage } from '../src/shared/ipc-channels.ts';

function msg(overrides: Partial<CachedMailMessage> & { id: number; accountId: string }): CachedMailMessage {
  return {
    mailboxId: 1,
    threadId: overrides.id,
    from: 'sender@zmail.im',
    to: ['alex@zmail.im'],
    cc: [],
    subject: 'Subject',
    snippet: '',
    bodyText: '',
    read: false,
    starred: false,
    placement: 'default',
    attachmentCount: 0,
    createdAt: '2026-11-27T10:00:00Z',
    ...overrides,
  };
}

const TEST_ACCOUNTS: DesktopAccountConfig[] = [
  {
    id: 'acct-work',
    email: 'alex@zmail.im',
    displayName: 'Alex Work',
    workspace: 'work',
    organizationId: 'org-42',
    apiBaseUrl: PRODUCTION_API_BASE,
    unreadCount: 2,
  },
  {
    id: 'acct-personal',
    email: 'alex@gmail.com',
    displayName: 'Alex Personal',
    workspace: 'personal',
    providerId: 'gmail',
    apiBaseUrl: PRODUCTION_API_BASE,
    unreadCount: 1,
  },
];

describe('On-device OTP extractor & auto-clearing clipboard guard', () => {
  it('extracts Chinese and English 4–8 digit OTPs and magic links accurately', () => {
    assert.deepEqual(
      extractVerificationCode('\u3010Zmail\u3011\u5b89\u5168\u63d0\u9192', '\u60a8\u597d\uff082026 \u7248\uff09\uff0c\u60a8\u7684\u767b\u5f55\u9a8c\u8bc1\u7801\uff1a849206\uff0c5\u5206\u949f\u5185\u6709\u6548\u3002'),
      { code: '849206', kind: 'otp' }
    );
    assert.deepEqual(
      extractVerificationCode('Your GitHub verification code', 'Enter security code 491028 to continue.'),
      { code: '491028', kind: 'otp' }
    );
    assert.deepEqual(
      extractVerificationCode('Google Verification', 'G-738291 is your one-time password.'),
      { code: '738291', kind: 'otp' }
    );
    assert.deepEqual(
      extractVerificationCode('Sign in to Linear', 'Click your magic link: https://linear.app/auth/magic?token=xyz'),
      { code: 'https://linear.app/auth/magic?token=xyz', kind: 'magic_link' }
    );
  });

  it('rejects years (2026), ports (:8080), URLs, and currency amounts without false positives', () => {
    assert.equal(
      extractVerificationCode(
        'Cloudflare Invoice #99214 for 2026',
        'Amount due $1480.00 USD on http://127.0.0.1:8080/invoices/554433 at 14:30.'
      ),
      null
    );
    assert.equal(
      extractVerificationCode('2026 Security Report', 'OTP policy review for 2026 completed on port 5174.'),
      null
    );
    assert.equal(maskVerificationCode('849206'), '84••06');
    assert.equal(maskVerificationCode('7391'), '7••1');
    assert.equal(maskVerificationCode('https://zmail.im/login?token=secret123'), 'https://zmail.im/•••');
  });

  it('finds newest unread OTP and auto-clears clipboard after timeout only if unchanged', () => {
    const latest = findLatestUnreadOtp([
      msg({ id: 1, accountId: 'acct-personal', subject: '\u9a8c\u8bc1\u7801 112233', createdAt: '2026-11-27T08:00:00Z' }),
      msg({ id: 2, accountId: 'acct-personal', subject: '\u767b\u5f55\u9a8c\u8bc1\u7801\uff1a998877', createdAt: '2026-11-27T09:00:00Z' }),
      msg({ id: 3, accountId: 'acct-personal', subject: '\u9a8c\u8bc1\u7801 556677', read: true, createdAt: '2026-11-27T10:00:00Z' }),
    ]);
    assert.equal(latest?.code, '998877');

    let clip = '';
    const scheduled: Array<() => void> = [];
    const guard = createSecretClipboardGuard(
      { readText: () => clip, writeText: (next) => { clip = next; } },
      (cb) => {
        scheduled.push(cb);
        return 1 as unknown as ReturnType<typeof setTimeout>;
      },
      () => { scheduled.length = 0; }
    );

    const res = guard.copySecret({ text: '849206', clearAfterMs: 30_000 });
    assert.equal(res.copied, true);
    assert.equal(clip, '849206');
    scheduled.pop()?.();
    assert.equal(clip, '', 'clipboard must clear when OTP is still unchanged');

    guard.copySecret({ text: '123456', clearAfterMs: 30_000 });
    clip = 'user-copied-other-text';
    scheduled.pop()?.();
    assert.equal(clip, 'user-copied-other-text', 'must not overwrite newer user clipboard content');
  });

  it('guards async clipboard reads against superseding copySecret, dispose, and rejections', async () => {
    let clip = '';
    const scheduled: Array<() => void> = [];
    const resolvers: Array<(v: string) => void> = [];
    const guard = createSecretClipboardGuard(
      {
        readText: () => new Promise<string>((r) => { resolvers.push(r); }),
        writeText: async (next) => { clip = next; },
      },
      (cb) => { scheduled.push(cb); return 1 as unknown as ReturnType<typeof setTimeout>; },
      () => { scheduled.length = 0; }
    );

    guard.copySecret({ text: '111111', clearAfterMs: 30_000 });
    scheduled.pop()?.();
    resolvers.shift()?.('111111');
    await Promise.resolve();
    assert.equal(clip, '', 'async read clears unchanged secret');

    guard.copySecret({ text: '222222', clearAfterMs: 30_000 });
    scheduled.pop()?.();
    guard.copySecret({ text: '333333', clearAfterMs: 30_000 });
    resolvers.shift()?.('222222');
    await Promise.resolve();
    assert.equal(clip, '333333', 'stale async read must not clear a newer secret');

    scheduled.pop()?.();
    guard.dispose();
    resolvers.shift()?.('333333');
    await Promise.resolve();
    assert.equal(clip, '333333', 'disposed guard must not clear clipboard');
  });
});

describe('Local Chief-of-Staff Briefing & Offline AI Mail Chat Copilot', () => {
  const sampleMessages: CachedMailMessage[] = [
    msg({
      id: 101,
      accountId: 'acct-work',
      from: 'cto@partner.io',
      subject: '[Urgent SLA] Production Contract Approval',
      bodyText: 'Please approve the partner SLA contract before 17:00 today.',
      starred: true,
      read: false,
      createdAt: '2026-11-27T09:30:00Z',
    }),
    msg({
      id: 102,
      accountId: 'acct-work',
      from: 'billing@cloudflare.com',
      subject: 'Cloudflare Monthly Invoice — $148.00 USD',
      bodyText: 'Your Cloudflare invoice for $148.00 USD is ready.',
      read: false,
      createdAt: '2026-11-27T08:00:00Z',
    }),
    msg({
      id: 103,
      accountId: 'acct-personal',
      from: 'newsletter@digest.example',
      subject: 'Weekly Tech Digest Newsletter',
      bodyText: 'Click here to unsubscribe from weekly marketing digest.',
      read: false,
      createdAt: '2026-11-27T07:00:00Z',
    }),
  ];

  it('builds local briefing with KPIs, urgent actions, bill amounts, SLA health, and noise filtering', () => {
    const brief = buildLocalBriefing(sampleMessages, TEST_ACCOUNTS, 24);
    assert.equal(brief.source, 'local');
    assert.ok(brief.kpis.actionRequiredCount >= 1);
    assert.equal(brief.kpis.billsAndAlertsCount, 1);
    assert.equal(brief.billsAndAlerts[0]?.amountLabel, '$148.00');
    assert.equal(brief.kpis.noiseFilteredCount, 1);
    assert.match(brief.traySummary, /Action Required/);
  });

  it('answers cross-account queries with citations, reply drafts, and dry-run bulk archive previews', () => {
    const billReply = runLocalAiMailChat('\u67e5 Cloudflare \u8d26\u5355', sampleMessages, TEST_ACCOUNTS);
    assert.equal(billReply.source, 'local');
    assert.ok(billReply.answer.includes('$148.00'));
    assert.equal(billReply.citations[0]?.messageId, '102');

    const urgentReply = runLocalAiMailChat('\u4eca\u5929\u6709\u54ea\u4e9b\u91cd\u8981\u90ae\u4ef6\uff1f\u5e2e\u6211\u8d77\u8349\u56de\u590d', sampleMessages, TEST_ACCOUNTS);
    assert.ok(urgentReply.citations.some((c) => c.messageId === '101'));
    assert.ok(urgentReply.replyDraftSuggestion);
    assert.equal(urgentReply.replyDraftSuggestion?.fromEmail, 'alex@zmail.im');

    const archiveReply = runLocalAiMailChat('\u9884\u89c8\u6279\u91cf\u5f52\u6863\u8ba2\u9605\u901a\u77e5', sampleMessages, TEST_ACCOUNTS);
    assert.equal(archiveReply.archivePreview?.dryRun, true);
    assert.deepEqual(archiveReply.archivePreview?.messageIds, ['103']);
    assert.equal(sampleMessages[2]?.placement, 'default', 'dry-run must not mutate messages');
  });
});

describe('Direct /v1 Auth, Inbox Sync, Briefing, AI Chat & SSE Stream', () => {
  it('defaults to https://zmail.im, supports password login, /v1/inbox-messages fallback, and Organization-Id', async () => {
    assert.equal(PRODUCTION_API_BASE, 'https://zmail.im');
    const seenRequests: Array<{ url: string; headers: Record<string, string> }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenRequests.push({ url, headers });

      if (url.endsWith('/v1/auth/login')) {
        return new Response(
          JSON.stringify({ code: 0, data: { access_token: 'tok_live_123', organization_id: 'org-42' } }),
          { status: 200 }
        );
      }
      if (url.includes('/v1/inbox-messages')) {
        return new Response('not found', { status: 404 });
      }
      if (url.includes('/v1/inbox')) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: [{ id: 501, from: 'ceo@zmail.im', subject: 'Welcome', created_at: '2026-11-27T10:00:00Z' }],
            meta: { next_cursor: 'cur_2' },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/v1/mail-briefing')) {
        return new Response(JSON.stringify({ code: 0, data: { headline: 'Live server briefing' } }), { status: 200 });
      }
      if (url.endsWith('/v1/mail-ai-chat')) {
        return new Response(JSON.stringify({ code: 0, data: { answer: 'Live AI answer', citations: [] } }), { status: 200 });
      }
      return new Response('unexpected', { status: 500 });
    };

    const login = await loginWithPasswordOnV1({
      apiBaseUrl: PRODUCTION_API_BASE,
      email: 'alex@zmail.im',
      password: 'secret',
      fetchImpl: mockFetch,
    });
    assert.equal(login.accessToken, 'tok_live_123');
    assert.equal(login.organizationId, 'org-42');

    const synced = await syncInboxFromV1({
      accountId: 'acct-work',
      apiBaseUrl: PRODUCTION_API_BASE,
      bearerToken: login.accessToken,
      organizationId: 'org-42',
      cursor: null,
      fetchImpl: mockFetch,
    });
    assert.equal(synced.messages.length, 1);
    assert.equal(synced.nextCursor, 'cur_2');
    assert.equal(seenRequests[1]?.headers['Organization-Id'], 'org-42');

    const liveBrief = await fetchMailBriefingOnV1({
      apiBaseUrl: PRODUCTION_API_BASE,
      bearerToken: login.accessToken,
      organizationId: 'org-42',
      fetchImpl: mockFetch,
    });
    assert.equal(liveBrief.source, 'live');
    assert.equal(liveBrief.headline, 'Live server briefing');

    const liveChat = await sendAiMailChatOnV1({
      apiBaseUrl: PRODUCTION_API_BASE,
      bearerToken: login.accessToken,
      organizationId: 'org-42',
      message: 'Ping',
      fetchImpl: mockFetch,
    });
    assert.equal(liveChat.source, 'live');
    assert.equal(liveChat.answer, 'Live AI answer');
  });

  it('parses SSE sync events and aborts cleanly', async () => {
    const received: unknown[] = [];
    const encoder = new TextEncoder();
    const sub = subscribeSyncFeedSSE({
      apiBaseUrl: PRODUCTION_API_BASE,
      bearerToken: 'tok_sse',
      organizationId: 'org-42',
      initialBackoffMs: 50,
      onEvent: (ev) => {
        received.push(ev);
        sub.close();
      },
      fetchImpl: async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('id: 91\nevent: message.received\ndata: {"message_id":77}\n\n'));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      },
    });
    await new Promise((r) => setTimeout(r, 30));
    sub.close();
    assert.equal(received.length, 1);
  });
});

describe('Preload bridge, Spotlight shortcuts, and Executive Tray menu', () => {
  it('wires preload bridge methods and handles shortcut conflicts gracefully', async () => {
    const calls: Array<{ channel: string; arg: unknown }> = [];
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const bridge = createPreloadBridge({
      invoke: async (channel: string, arg?: unknown) => {
        calls.push({ channel, arg });
        return { ok: true };
      },
      on: (channel: string, cb: (...args: unknown[]) => void) => {
        listeners.set(channel, cb);
        return undefined as never;
      },
      removeListener: (channel: string) => {
        listeners.delete(channel);
        return undefined as never;
      },
    });

    await bridge.copySecretToClipboard({ text: '849206' });
    await bridge.updateBriefSummary({ summary: '🔴 2 Action Required · 4 Unread', actionRequiredCount: 2, unreadCount: 4 });
    assert.equal(calls[0]?.channel, IPC_CHANNELS.APP_COPY_SECRET);
    assert.equal(calls[1]?.channel, IPC_CHANNELS.APP_UPDATE_BRIEF_SUMMARY);

    let toggled = 0;
    const unsub = bridge.onSpotlightToggled(() => { toggled += 1; });
    listeners.get(IPC_CHANNELS.EVENT_SPOTLIGHT_TOGGLED)?.();
    assert.equal(toggled, 1);
    unsub();
    assert.equal(listeners.has(IPC_CHANNELS.EVENT_SPOTLIGHT_TOGGLED), false);

    const registered = registerSpotlightShortcuts(
      {
        register: (acc) => {
          if (acc === 'Alt+Space') throw new Error('already bound');
          return true;
        },
        unregisterAll: () => undefined,
      },
      () => undefined
    );
    assert.deepEqual(registered, ['CommandOrControl+Shift+M']);

    const menu = buildExecutiveTrayMenuTemplate(
      5,
      { summary: '🔴 2 Action Required · 5 Unread', actionRequiredCount: 2, unreadCount: 5 },
      {
        onOpenBriefing: () => undefined,
        onOpenCopilot: () => undefined,
        onToggleSpotlight: () => undefined,
        onQuickCompose: () => undefined,
        onSyncNow: () => undefined,
        onOpenWindow: () => undefined,
      }
    );
    assert.ok(menu.some((item) => item.label?.includes('🔴 2 Action Required · 5 Unread')));
    assert.ok(menu.some((item) => item.label === 'Open Morning Briefing'));
    assert.ok(menu.some((item) => item.label === 'Ask AI Copilot (⌘J)'));
    assert.equal(formatExecutiveTrayStatus(0, null), '🟢 All Clear · 0 Unread');
  });
});
