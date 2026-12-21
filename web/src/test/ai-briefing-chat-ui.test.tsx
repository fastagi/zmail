import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MailBotSettings, MailBriefing } from '@/features/mailbox/ai-copilot-schemas';
import { AiMailChatPanel } from '@/features/mailbox/components/ai-mail-chat-panel';
import { InboxBriefingDialog } from '@/features/mailbox/components/inbox-briefing-dialog';
import { InboxTriagePanel } from '@/features/mailbox/components/inbox-triage-panel';
import { InlineQuickReply } from '@/features/mailbox/components/inline-quick-reply';
import { forgetQuickReplyDrafts } from '@/features/mailbox/components/quick-reply-drafts';
import { MailBotSettingsDialog } from '@/features/mailbox/components/mail-bot-settings-dialog';
import { MailOrganizationBoundary } from '@/features/mailbox/components/mail-organization';
import { useMailShortcuts } from '@/features/mailbox/hooks/use-mail-shortcuts';
import { aiCopilotService } from '@/features/mailbox/services/ai-copilot-service';
import { triageService } from '@/features/mailbox/services/triage-service';
import type { InboxItem, MailMessage, Mailbox } from '@/features/mailbox/types';
import { messages } from '@/i18n/modules';
import zhHansMailbox from '@/i18n/modules/mailbox/zh-Hans';

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() })
);

vi.mock('sonner', () => ({ toast }));

function makeMessage(overrides: Partial<MailMessage> = {}): MailMessage {
  return {
    id: 88,
    mailbox_id: 2,
    direction: 'inbound',
    status: 'received',
    from: { address: 'partner@acme.io', name: 'Clara Lin' },
    to: ['sales@zmail.test'],
    cc: [],
    subject: 'Enterprise MSA Contract Review',
    read: false,
    failure_code: '',
    queued_reason: null,
    last_event: '',
    attachment_count: 1,
    template_id: null,
    created_at: '2026-11-27T08:00:00Z',
    placement: 'default',
    folder_id: null,
    label_ids: [],
    starred: false,
    thread_id: 88,
    trashed_at: null,
    text_body: 'Could we finalize clause 4 before Friday?',
    html_body: '',
    message_id: 'msg-88@acme.io',
    in_reply_to: '',
    events: [],
    attachments: [],
    ...overrides,
  };
}

function makeInboxItem(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    id: 88,
    mailbox_id: 2,
    mailbox_address: 'sales@zmail.test',
    direction: 'inbound',
    status: 'received',
    from: { address: 'partner@acme.io', name: 'Clara Lin' },
    to: ['sales@zmail.test'],
    cc: [],
    subject: 'Enterprise MSA Contract Review',
    read: false,
    failure_code: '',
    queued_reason: null,
    last_event: '',
    attachment_count: 1,
    template_id: null,
    created_at: '2026-11-27T08:00:00Z',
    placement: 'default',
    folder_id: null,
    label_ids: [],
    starred: false,
    thread_id: 88,
    trashed_at: null,
    role_id: null,
    snippet: 'Could we finalize clause 4 before Friday?',
    triage: {
      category: 'reply',
      reason: 'Asks you to confirm contract clause',
      due_at: null,
      source: 'ai',
    },
    ...overrides,
  };
}

function makeMailbox(overrides: Partial<Mailbox> = {}): Mailbox {
  return {
    id: 2,
    address: 'sales@zmail.test',
    display_name: 'Sales Desk',
    type: 'shared',
    owner_user_id: null,
    awaiting_handover: false,
    sealed_before: null,
    webhooks_enabled: false,
    access: {
      view: true,
      send: true,
      manage_members: true,
      administer: true,
      see_history: true,
      organize: true,
    },
    unread_count: 3,
    created_at: '2026-11-20T00:00:00Z',
    role_id: null,
    ...overrides,
  };
}

function renderWithProviders(
  ui: React.ReactNode,
  { locale = 'zh-Hans' }: { locale?: 'en-US' | 'zh-Hans' } = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const localeMessages =
    locale === 'zh-Hans'
      ? ({ ...messages, mailbox: zhHansMailbox } as unknown as AbstractIntlMessages)
      : (messages as unknown as AbstractIntlMessages);

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <NextIntlClientProvider locale={locale} timeZone="UTC" messages={localeMessages}>
          <MailOrganizationBoundary
            scope={{
              status: 'ready',
              organization: {
                id: 10,
                name: 'Zmail HQ',
                personal: false,
                canManage: true,
                features: {
                  broadcasts: true,
                  contacts: true,
                  templates: true,
                  api_keys: true,
                  mail_clients: true,
                  developer: true,
                },
              },
              organizations: [
                {
                  id: 10,
                  name: 'Zmail HQ',
                  slug: 'zmail-hq',
                  role: 'owner',
                  created_at: '2026-11-20T00:00:00Z',
                  updated_at: '2026-11-20T00:00:00Z',
                },
              ],
              select: () => undefined,
            }}
          >
            {() => ui}
          </MailOrganizationBoundary>
        </NextIntlClientProvider>
      </QueryClientProvider>
    ),
  };
}

function aiSetting(on: boolean) {
  return {
    available: on,
    enabled: on,
    daily_message_cap: 200,
    draft_enabled: on,
    instance_daily_cap: 1000,
    updated_at: null,
  };
}

describe('Stage 1: Enhanced AI Draft with Quick Intent Chips', () => {
  beforeEach(() => {
    // A reply typed in one test is kept for its message; each test starts with none.
    forgetQuickReplyDrafts();
    toast.success.mockReset();
    toast.error.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('generates an AI draft inline from quick-intent pills + custom note and displays basis citations', async () => {
    const replyDraftSpy = vi.spyOn(triageService, 'replyDraft').mockResolvedValue({
      body: '您好 Clara，已确认合同第 4 条修改方案，周二下午 3 点我们可以电话对齐。',
      basis: [{ kind: 'message', id: 88, label: 'Enterprise MSA Contract Review' }],
    });

    vi.spyOn(triageService, 'setting').mockResolvedValue(aiSetting(true));
    const target = makeMessage();
    renderWithProviders(
      <InlineQuickReply
        organizationId={10}
        mailboxId={2}
        mailboxAddress="sales@zmail.test"
        replyTarget={target}
        forwardTarget={target}
        onPopOutReply={vi.fn()}
        onPopOutReplyAll={vi.fn()}
        onForward={vi.fn()}
      />,
      { locale: 'zh-Hans' }
    );

    fireEvent.click(screen.getByRole('button', { name: '页内回复' }));

    const instructionInput = await screen.findByLabelText('AI 回复草稿补充要求');
    fireEvent.change(instructionInput, { target: { value: '周二下午 3 点有空' } });

    fireEvent.click(screen.getByRole('button', { name: '礼貌确认' }));

    await waitFor(() => {
      expect(replyDraftSpy).toHaveBeenCalledWith(10, 2, 88, {
        tone: 'confirm',
        instructions: '周二下午 3 点有空',
      });
    });

    const replyBox = screen.getByLabelText('输入快捷回复内容…') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(replyBox.value).toContain('已确认合同第 4 条修改方案');
    });
    expect(screen.getByText('依据：Enterprise MSA Contract Review')).toBeInTheDocument();

    fireEvent.change(replyBox, { target: { value: `${replyBox.value}\n祝好！` } });
    expect(replyBox.value).toContain('祝好！');
  });

  it('hides the AI draft pills when reply drafts are off for the organization', async () => {
    const settingSpy = vi.spyOn(triageService, 'setting').mockResolvedValue(aiSetting(false));
    const target = makeMessage();
    renderWithProviders(
      <InlineQuickReply
        organizationId={10}
        mailboxId={2}
        mailboxAddress="sales@zmail.test"
        replyTarget={target}
        forwardTarget={target}
        onPopOutReply={vi.fn()}
        onPopOutReplyAll={vi.fn()}
        onForward={vi.fn()}
      />,
      { locale: 'zh-Hans' }
    );

    fireEvent.click(screen.getByRole('button', { name: '页内回复' }));
    await waitFor(() => expect(settingSpy).toHaveBeenCalledWith(10));
    expect(screen.getByLabelText('输入快捷回复内容…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '礼貌确认' })).toBeNull();
    expect(screen.queryByLabelText('AI 回复草稿补充要求')).toBeNull();
  });

  it('passes tone intent from InboxTriagePanel and hands off draft to composer', async () => {
    const replyDraftSpy = vi.spyOn(triageService, 'replyDraft').mockResolvedValue({
      body: 'Hello Clara, thank you for sharing the MSA draft. We will review shortly.',
      basis: [{ kind: 'message', id: 88, label: 'Enterprise MSA Contract Review' }],
    });
    const onUseDraft = vi.fn();
    const item = makeInboxItem();
    const target = makeMessage();

    renderWithProviders(
      <InboxTriagePanel
        item={item}
        replyTarget={target}
        canSend
        menuOpen={false}
        onMenuOpenChange={vi.fn()}
        onUseDraft={onUseDraft}
      />,
      { locale: 'zh-Hans' }
    );

    fireEvent.click(screen.getByRole('button', { name: '英文回复' }));

    await waitFor(() => {
      expect(replyDraftSpy).toHaveBeenCalledWith(10, 2, 88, {
        tone: 'english',
        instructions: undefined,
      });
    });

    expect(
      await screen.findByText(/Hello Clara, thank you for sharing the MSA draft/u)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '用这个草稿回复' }));
    expect(onUseDraft).toHaveBeenCalledWith(
      target,
      'Hello Clara, thank you for sharing the MSA draft. We will review shortly.'
    );
  });
});

describe('Stage 2: Chief-of-Staff Daily Briefing & Feishu Bot Settings', () => {
  beforeEach(() => {
    toast.success.mockReset();
    toast.error.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders KPI stats, overdue SLA badge, opens clicked message, and pushes briefing to Feishu', async () => {
    const mockBriefing: MailBriefing = {
      generated_at: '2026-11-27T09:30:00Z',
      window_hours: 24,
      ai_powered: true,
      headline: '今日共 2 封高优合作邮件待回复，销售共享邮箱有 1 封超时未回询盘。',
      stats: {
        unread_total: 9,
        action_required_count: 2,
        bills_and_alerts_count: 1,
        overdue_shared_count: 1,
        noise_filtered_count: 6,
      },
      action_required: [
        {
          mailbox_id: 2,
          mailbox_address: 'sales@zmail.test',
          message_id: 88,
          thread_id: 88,
          from: 'Clara Lin <partner@acme.io>',
          subject: 'Enterprise MSA Contract Review',
          summary: '对方请我们在周五前确认第 4 条赔偿上限条款。',
          category: 'deadline',
          due_at: '2026-11-29T18:00:00Z',
          received_at: '2026-11-27T08:00:00Z',
        },
      ],
      bills_and_alerts: [
        {
          mailbox_id: 2,
          mailbox_address: 'billing@zmail.test',
          message_id: 91,
          thread_id: 91,
          from: 'Cloudflare Billing <billing@cloudflare.com>',
          subject: 'Invoice #CF-2026-11',
          summary: '11 月账单已出账，金额 $240.00。',
          kind: 'invoice',
          received_at: '2026-11-27T06:00:00Z',
        },
      ],
      shared_mailbox_health: [
        {
          mailbox_id: 2,
          mailbox_address: 'sales@zmail.test',
          display_name: '销售问询共享箱',
          inbound_count: 8,
          replied_count: 7,
          overdue_count: 1,
          oldest_unreplied_subject: 'Enterprise Pricing Quote',
          oldest_unreplied_message_id: 75,
          oldest_unreplied_minutes: 310,
        },
      ],
    };

    vi.spyOn(aiCopilotService, 'briefing').mockResolvedValue(mockBriefing);
    const pushSpy = vi.spyOn(aiCopilotService, 'testBotSettings').mockResolvedValue();
    const onSelectMessage = vi.fn();
    const onOpenChange = vi.fn();
    const onOpenBotSettings = vi.fn();

    renderWithProviders(
      <InboxBriefingDialog
        organizationId={10}
        open
        onOpenChange={onOpenChange}
        onSelectMessage={onSelectMessage}
        onSelectMailbox={vi.fn()}
        onOpenBotSettings={onOpenBotSettings}
      />,
      { locale: 'zh-Hans' }
    );

    expect(await screen.findByText(mockBriefing.headline)).toBeInTheDocument();
    expect(screen.getByText('已自动折叠过滤 6 封推广与低优通知。')).toBeInTheDocument();
    expect(screen.getByText('1 封超 4 小时未回')).toBeInTheDocument();
    expect(screen.getByText('最早未回（310 分钟）：Enterprise Pricing Quote')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '立即推送简报到飞书' }));
    await waitFor(() => {
      expect(pushSpy).toHaveBeenCalledWith(10, { kind: 'briefing' });
      expect(toast.success).toHaveBeenCalledWith('今日参谋简报已推送到飞书。');
    });

    fireEvent.click(screen.getByText('Enterprise MSA Contract Review'));
    expect(onSelectMessage).toHaveBeenCalledWith(
      expect.objectContaining({ mailboxId: 2, messageId: 88 })
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('configures Feishu Bot webhook, DND schedule, and triggers a test Feishu card', async () => {
    const initialSettings: MailBotSettings = {
      enabled: false,
      feishu_webhook_configured: false,
      feishu_webhook_masked: '',
      feishu_secret_configured: false,
      has_whatsapp_webhook: false,
      whatsapp_webhook_masked: '',
      filter_mode: 'important_only',
      dnd_enabled: true,
      dnd_start: '23:00',
      dnd_end: '08:00',
      timezone: 'Asia/Shanghai',
      morning_brief_time: '09:30',
      evening_brief_time: '18:00',
      updated_at: null,
    };

    vi.spyOn(aiCopilotService, 'botSettings').mockResolvedValue(initialSettings);
    const saveSpy = vi
      .spyOn(aiCopilotService, 'saveBotSettings')
      .mockImplementation(async (_orgId, input) => ({
        ...initialSettings,
        enabled: input.enabled,
        feishu_webhook_configured: Boolean(input.feishu_webhook_url),
        feishu_webhook_masked: 'https://open.feishu.cn/…abc123',
        feishu_secret_configured: Boolean(input.feishu_secret),
        has_whatsapp_webhook: Boolean(input.whatsapp_webhook_url),
        whatsapp_webhook_masked: input.whatsapp_webhook_url
          ? 'https://hooks.example.com/.../****7788'
          : '',
        filter_mode: input.filter_mode,
        dnd_enabled: input.dnd_enabled,
        dnd_start: input.dnd_start,
        dnd_end: input.dnd_end,
        timezone: input.timezone,
        morning_brief_time: input.morning_brief_time,
        evening_brief_time: input.evening_brief_time,
        updated_at: '2026-11-27T10:00:00Z',
      }));
    const testSpy = vi.spyOn(aiCopilotService, 'testBotSettings').mockResolvedValue();

    renderWithProviders(<MailBotSettingsDialog organizationId={10} open onOpenChange={vi.fn()} />, {
      locale: 'zh-Hans',
    });

    const enableSwitch = await screen.findByRole('switch', { name: '启用秘书 Bot 自动推送' });
    fireEvent.click(enableSwitch);

    fireEvent.change(screen.getByLabelText('飞书 Webhook 地址'), {
      target: { value: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc123' },
    });
    fireEvent.change(screen.getByLabelText('签名校验密钥 Secret（可选）'), {
      target: { value: 'sec-xyz' },
    });

    fireEvent.click(screen.getByRole('button', { name: '发送测试飞书卡片' }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        10,
        expect.objectContaining({
          enabled: true,
          feishu_webhook_url: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc123',
          feishu_secret: 'sec-xyz',
          filter_mode: 'important_only',
          dnd_start: '23:00',
          dnd_end: '08:00',
          morning_brief_time: '09:30',
          evening_brief_time: '18:00',
        })
      );
      expect(testSpy).toHaveBeenCalledWith(10, { kind: 'test' });
      expect(toast.success).toHaveBeenCalledWith('测试卡片已发送到飞书！');
    });
  });

  it('prefills the viewer timezone until bot settings are first saved', async () => {
    const zone = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ timeZone: 'Europe/Berlin' } as Intl.ResolvedDateTimeFormatOptions);
    const base: MailBotSettings = {
      enabled: false,
      feishu_webhook_configured: false,
      feishu_webhook_masked: '',
      feishu_secret_configured: false,
      has_whatsapp_webhook: false,
      whatsapp_webhook_masked: '',
      filter_mode: 'important_only',
      dnd_enabled: true,
      dnd_start: '23:00',
      dnd_end: '08:00',
      timezone: 'Asia/Shanghai',
      morning_brief_time: '09:30',
      evening_brief_time: '18:00',
      updated_at: null,
    };
    const settings = vi.spyOn(aiCopilotService, 'botSettings').mockResolvedValue(base);

    const first = renderWithProviders(
      <MailBotSettingsDialog organizationId={10} open onOpenChange={vi.fn()} />,
      { locale: 'en-US' }
    );
    await waitFor(() => expect(screen.getByLabelText('Timezone')).toHaveValue('Europe/Berlin'));
    first.unmount();

    // A saved choice is the user's, even when it differs from where they are now.
    settings.mockResolvedValue({ ...base, updated_at: '2026-11-27T10:00:00Z' });
    renderWithProviders(<MailBotSettingsDialog organizationId={10} open onOpenChange={vi.fn()} />, {
      locale: 'en-US',
    });
    await waitFor(() => expect(screen.getByLabelText('Timezone')).toHaveValue('Asia/Shanghai'));
    zone.mockRestore();
  });

  it('displays masked WhatsApp webhook without hydrating plaintext and clears via clear_whatsapp_webhook', async () => {
    const configuredSettings: MailBotSettings = {
      enabled: true,
      feishu_webhook_configured: false,
      feishu_webhook_masked: '',
      feishu_secret_configured: false,
      has_whatsapp_webhook: true,
      whatsapp_webhook_masked: 'https://hooks.example.com/.../****7788',
      filter_mode: 'important_only',
      dnd_enabled: true,
      dnd_start: '23:00',
      dnd_end: '08:00',
      timezone: 'Asia/Shanghai',
      morning_brief_time: '09:30',
      evening_brief_time: '18:00',
      updated_at: '2026-11-27T10:00:00Z',
    };

    vi.spyOn(aiCopilotService, 'botSettings').mockResolvedValue(configuredSettings);
    const saveSpy = vi.spyOn(aiCopilotService, 'saveBotSettings').mockResolvedValue({
      ...configuredSettings,
      has_whatsapp_webhook: false,
      whatsapp_webhook_masked: '',
    });

    renderWithProviders(<MailBotSettingsDialog organizationId={10} open onOpenChange={vi.fn()} />, {
      locale: 'zh-Hans',
    });

    expect(
      await screen.findByText('已配置：https://hooks.example.com/.../****7788')
    ).toBeInTheDocument();

    const waInput = screen.getByLabelText(
      'WhatsApp / 外部 Webhook 桥接地址（可选）'
    ) as HTMLInputElement;
    expect(waInput.value).toBe('');

    // Typing a value then checking clear must send clear_whatsapp_webhook without whatsapp_webhook_url.
    fireEvent.change(waInput, {
      target: { value: 'https://hooks.example.com/whatsapp/draft-value' },
    });
    const clearCheckbox = screen.getByLabelText('清除已绑定的 WhatsApp Webhook');
    fireEvent.click(clearCheckbox);
    expect(waInput).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });
    const sentPayload = saveSpy.mock.calls[0]?.[1];
    expect(sentPayload).toMatchObject({ clear_whatsapp_webhook: true });
    expect(sentPayload).not.toHaveProperty('whatsapp_webhook_url');
  });
});

describe('Stage 3: ⌘J AI Mail Chat Copilot citations, draft handoff & archive confirmation', () => {
  beforeEach(() => {
    toast.success.mockReset();
    toast.error.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('binds Cmd+J / Ctrl+J shortcut to toggle copilot even while focused in a field', () => {
    const onCopilot = vi.fn();
    function Harness() {
      useMailShortcuts({ copilot: onCopilot }, { enabled: true });
      return <input aria-label="Search input" />;
    }

    render(<Harness />);
    const input = screen.getByLabelText('Search input');
    input.focus();

    act(() => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true, cancelable: true })
      );
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true, cancelable: true })
      );
    });

    expect(onCopilot).toHaveBeenCalledTimes(2);
  });

  it('renders citation pills, suggested draft handoff, and confirms dry-run bulk archive', async () => {
    const chatSpy = vi
      .spyOn(aiCopilotService, 'chat')
      .mockResolvedValueOnce({
        reply: '找到 2 封 7 天前的推广通知，确认后将移入归档，并附上一封待回邮件草稿：',
        ai_powered: true,
        citations: [
          {
            mailbox_id: 2,
            mailbox_address: 'sales@zmail.test',
            message_id: 88,
            thread_id: 88,
            from: 'Clara Lin <partner@acme.io>',
            subject: 'Enterprise MSA Contract Review',
            snippet: 'Could we finalize clause 4 before Friday?',
            received_at: '2026-11-27T08:00:00Z',
          },
        ],
        suggested_draft: {
          mailbox_id: 2,
          reply_to_message_id: 88,
          to: 'partner@acme.io',
          subject: 'Re: Enterprise MSA Contract Review',
          body: 'Hi Clara, we agree to the updated clause 4.',
        },
        action_preview: {
          type: 'archive_messages',
          count: 2,
          summary: '准备归档 2 封低优推广邮件（执行前不会改动收件箱）。',
          items: [
            { mailbox_id: 2, message_id: 51, subject: 'Weekly SaaS Digest #42' },
            { mailbox_id: 2, message_id: 52, subject: 'Black Friday Cloud Promo' },
          ],
        },
        action_applied: null,
      })
      .mockResolvedValueOnce({
        reply: '已完成归档。',
        ai_powered: true,
        citations: [],
        suggested_draft: null,
        action_preview: null,
        action_applied: { type: 'archive_messages', applied_count: 2 },
      });

    const onSelectMessage = vi.fn();
    const onOpenSuggestedDraft = vi.fn();

    renderWithProviders(
      <AiMailChatPanel
        organizationId={10}
        narrowedMailbox={makeMailbox()}
        openItem={makeInboxItem()}
        onClose={vi.fn()}
        onSelectMessage={onSelectMessage}
        onOpenSuggestedDraft={onOpenSuggestedDraft}
      />,
      { locale: 'zh-Hans' }
    );

    fireEvent.click(screen.getByRole('button', { name: '归档 7 天前的推广通知' }));

    await waitFor(() => {
      expect(chatSpy).toHaveBeenCalledWith(10, {
        message: '归档 7 天前的推广通知',
        history: [],
        mailbox_id: 2,
      });
    });

    const panel = screen.getByRole('complementary', { name: 'AI 邮件副驾' });

    const citationBtn = await within(panel).findByRole('button', {
      name: 'Enterprise MSA Contract Review',
    });
    fireEvent.click(citationBtn);
    expect(onSelectMessage).toHaveBeenCalledWith(
      expect.objectContaining({ mailboxId: 2, messageId: 88 })
    );

    fireEvent.click(within(panel).getByRole('button', { name: '在写信窗打开并编辑' }));
    expect(onOpenSuggestedDraft).toHaveBeenCalledWith({
      mailbox_id: 2,
      reply_to_message_id: 88,
      to: 'partner@acme.io',
      subject: 'Re: Enterprise MSA Contract Review',
      body: 'Hi Clara, we agree to the updated clause 4.',
    });

    const confirmBtn = within(panel).getByRole('button', { name: '确认归档 2 封' });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(chatSpy).toHaveBeenLastCalledWith(
        10,
        expect.objectContaining({
          confirm_action: {
            type: 'archive_messages',
            items: [
              { mailbox_id: 2, message_id: 51 },
              { mailbox_id: 2, message_id: 52 },
            ],
          },
        })
      );
    });

    expect(await within(panel).findByText('已归档 2 封邮件')).toBeInTheDocument();
  });
});
