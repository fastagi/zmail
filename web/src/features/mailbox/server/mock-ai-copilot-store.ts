import 'server-only';

import type {
  MailAiChatActionPreview,
  MailAiChatCitation,
  MailAiChatInput,
  MailAiChatResponse,
  MailBotFilterMode,
  MailBotSettings,
  MailBotSettingsInput,
  MailBotTestKind,
  MailBriefing,
  MailBriefingActionItem,
  MailBriefingBillAlertItem,
  MailBriefingSharedHealth,
} from '@/features/mailbox/ai-copilot-schemas';
import {
  mockMailboxStore,
  type MailboxViewer,
} from '@/features/mailbox/server/mock-mailbox-store';
import type { InboxItem, Mailbox } from '@/features/mailbox/types';

interface StoredBotSettings {
  enabled: boolean;
  feishuWebhookUrl: string;
  feishuSecret: string;
  whatsappWebhookUrl: string;
  filterMode: MailBotFilterMode;
  dndEnabled: boolean;
  dndStart: string;
  dndEnd: string;
  timezone: string;
  morningBriefTime: string;
  eveningBriefTime: string;
  updatedAt: string | null;
}

const billPattern = /invoice|bill|receipt|payment|statement|alert|security|\u8d26\u5355|\u53d1\u7968|\u4ed8\u6b3e|\u6536\u636e|\u544a\u8b66|\u7eed\u8d39/iu;
const promoPattern = /newsletter|promo|digest|marketing|unsubscribe|weekly|\u63a8\u5e7f|\u8ba2\u9605|\u5468\u62a5|\u6d3b\u52a8|\u901a\u77e5/iu;
const urgentPattern = /\?|\uff1f|urgent|asap|deadline|approve|reply|review|\u8bf7|\u786e\u8ba4|\u5ba1\u6279|\u5408\u540c|\u62a5\u4ef7|\u5c3d\u5feb/iu;
const draftAskPattern = /draft|reply|respond|\u8d77\u8349|\u5e2e\u6211\u56de|\u56de\u590d/iu;
const archiveAskPattern = /archive|clean|promo|newsletter|\u5f52\u6863|\u6e05\u7406|\u63a8\u5e7f|\u901a\u77e5/iu;

function maskWebhookUrl(url: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    const tail = parsed.pathname.slice(-6);
    return `${parsed.origin}/…${tail}`;
  } catch {
    return url.length > 14 ? `${url.slice(0, 8)}…${url.slice(-4)}` : '••••••';
  }
}

function formatFrom(from: InboxItem['from']): string {
  return from.name ? `${from.name} <${from.address}>` : from.address;
}

export class MockAiCopilotStore {
  private botSettingsMap = new Map<string, StoredBotSettings>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  private botKey(organizationId: number, userId: number): string {
    return `${organizationId}:${userId}`;
  }

  getBotSettings(organizationId: number, viewer: MailboxViewer): MailBotSettings {
    const stored = this.botSettingsMap.get(this.botKey(organizationId, viewer.userId));
    const webhookUrl = stored?.feishuWebhookUrl ?? '';
    const whatsappWebhookUrl = stored?.whatsappWebhookUrl ?? '';
    return {
      enabled: stored?.enabled ?? false,
      feishu_webhook_configured: webhookUrl !== '',
      feishu_webhook_masked: maskWebhookUrl(webhookUrl),
      feishu_secret_configured: Boolean(stored?.feishuSecret),
      has_whatsapp_webhook: whatsappWebhookUrl !== '',
      whatsapp_webhook_masked: maskWebhookUrl(whatsappWebhookUrl),
      filter_mode: stored?.filterMode ?? 'important_only',
      dnd_enabled: stored?.dndEnabled ?? true,
      dnd_start: stored?.dndStart ?? '23:00',
      dnd_end: stored?.dndEnd ?? '08:00',
      timezone: stored?.timezone ?? 'Asia/Shanghai',
      morning_brief_time: stored?.morningBriefTime ?? '09:30',
      evening_brief_time: stored?.eveningBriefTime ?? '18:00',
      updated_at: stored?.updatedAt ?? null,
    };
  }

  saveBotSettings(
    organizationId: number,
    viewer: MailboxViewer,
    input: MailBotSettingsInput
  ): MailBotSettings {
    const key = this.botKey(organizationId, viewer.userId);
    const prev = this.botSettingsMap.get(key);
    let feishuWebhookUrl = prev?.feishuWebhookUrl ?? '';
    let feishuSecret = prev?.feishuSecret ?? '';
    if (input.clear_feishu_webhook) {
      feishuWebhookUrl = '';
      feishuSecret = '';
    } else {
      if (typeof input.feishu_webhook_url === 'string' && input.feishu_webhook_url.trim() !== '') {
        feishuWebhookUrl = input.feishu_webhook_url.trim();
      }
      if (typeof input.feishu_secret === 'string' && input.feishu_secret.trim() !== '') {
        feishuSecret = input.feishu_secret.trim();
      }
    }
    let whatsappWebhookUrl = prev?.whatsappWebhookUrl ?? '';
    if (input.clear_whatsapp_webhook) {
      whatsappWebhookUrl = '';
    } else if (
      typeof input.whatsapp_webhook_url === 'string' &&
      input.whatsapp_webhook_url.trim() !== ''
    ) {
      whatsappWebhookUrl = input.whatsapp_webhook_url.trim();
    }
    const updatedAt = this.now().toISOString().replace(/\.\d{3}Z$/u, 'Z');
    this.botSettingsMap.set(key, {
      enabled: input.enabled,
      feishuWebhookUrl,
      feishuSecret,
      whatsappWebhookUrl,
      filterMode: input.filter_mode,
      dndEnabled: input.dnd_enabled,
      dndStart: input.dnd_start,
      dndEnd: input.dnd_end,
      timezone: input.timezone,
      morningBriefTime: input.morning_brief_time,
      eveningBriefTime: input.evening_brief_time,
      updatedAt,
    });
    return this.getBotSettings(organizationId, viewer);
  }

  testBotSettings(
    organizationId: number,
    viewer: MailboxViewer,
    kind: MailBotTestKind
  ): { ok: true; kind: MailBotTestKind; sent_at: string } | { ok: false; error: 'not_configured' } {
    const settings = this.getBotSettings(organizationId, viewer);
    if (!settings.feishu_webhook_configured && !settings.has_whatsapp_webhook) {
      return { ok: false, error: 'not_configured' };
    }
    return {
      ok: true,
      kind,
      sent_at: this.now().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
    };
  }

  private collectInboxItems(
    organizationId: number,
    viewer: MailboxViewer,
    mailboxId?: number | null
  ): { mailboxes: Mailbox[]; items: InboxItem[] } {
    const mailboxes = mockMailboxStore
      .list(organizationId, viewer)
      .filter(mailbox => mailbox.access.view);
    const listing = mockMailboxStore.listInbox(organizationId, viewer, {
      view: 'all',
      tz: 'UTC',
      perPage: 100,
      ...(mailboxId ? { mailboxId } : {}),
    });
    const items = listing.ok ? listing.value.items : [];
    return { mailboxes, items };
  }

  briefing(organizationId: number, viewer: MailboxViewer, windowHours = 24): MailBriefing {
    const nowMs = this.now().getTime();
    const { mailboxes, items } = this.collectInboxItems(organizationId, viewer);
    const inbound = items.filter(item => item.direction === 'inbound');
    const unreadTotal = inbound.filter(item => !item.read).length;

    const actionRequired: MailBriefingActionItem[] = [];
    const billsAndAlerts: MailBriefingBillAlertItem[] = [];
    let noiseFilteredCount = 0;

    for (const item of inbound) {
      const text = `${item.subject} ${item.snippet}`;
      if (billPattern.test(text)) {
        billsAndAlerts.push({
          mailbox_id: item.mailbox_id,
          mailbox_address: item.mailbox_address,
          message_id: item.id,
          thread_id: item.thread_id,
          from: formatFrom(item.from),
          subject: item.subject,
          summary: item.snippet || item.subject,
          kind: /alert|security|\u544a\u8b66/iu.test(text) ? 'security_alert' : 'invoice',
          received_at: item.created_at,
        });
      } else if (promoPattern.test(text)) {
        noiseFilteredCount += 1;
      } else if (!item.read || urgentPattern.test(text)) {
        actionRequired.push({
          mailbox_id: item.mailbox_id,
          mailbox_address: item.mailbox_address,
          message_id: item.id,
          thread_id: item.thread_id,
          from: formatFrom(item.from),
          subject: item.subject,
          summary: item.snippet || item.subject,
          category: /deadline|before|\u524d/iu.test(text) ? 'deadline' : 'reply',
          due_at: null,
          received_at: item.created_at,
        });
      }
    }

    const sharedHealth: MailBriefingSharedHealth[] = mailboxes
      .filter(mailbox => mailbox.type === 'shared')
      .map(mailbox => {
        const boxMessages = items.filter(item => item.mailbox_id === mailbox.id);
        const boxInbound = boxMessages.filter(item => item.direction === 'inbound');
        const boxOutboundThreads = new Set(
          boxMessages.filter(item => item.direction === 'outbound').map(item => item.thread_id)
        );
        const unreplied = boxInbound.filter(item => !boxOutboundThreads.has(item.thread_id));
        let overdueCount = 0;
        let oldestMinutes = 0;
        let oldestSubject: string | null = null;
        let oldestMessageId: number | null = null;
        for (const msg of unreplied) {
          const ageMinutes = Math.max(
            0,
            Math.floor((nowMs - Date.parse(msg.created_at)) / 60_000)
          );
          if (ageMinutes >= 240) overdueCount += 1;
          if (ageMinutes >= oldestMinutes) {
            oldestMinutes = ageMinutes;
            oldestSubject = msg.subject;
            oldestMessageId = msg.id;
          }
        }
        return {
          mailbox_id: mailbox.id,
          mailbox_address: mailbox.address,
          display_name: mailbox.display_name || mailbox.address,
          inbound_count: boxInbound.length,
          replied_count: Math.max(0, boxInbound.length - unreplied.length),
          overdue_count: overdueCount,
          oldest_unreplied_subject: oldestSubject ?? '',
          oldest_unreplied_message_id: oldestMessageId,
          oldest_unreplied_minutes: oldestMinutes,
        };
      });

    const overdueSharedCount = sharedHealth.reduce((sum, row) => sum + row.overdue_count, 0);
    const headline =
      actionRequired.length > 0
        ? `${actionRequired.length} priority thread(s) awaiting your reply across ${mailboxes.length} mailbox(es).`
        : `Inbox is clear — ${unreadTotal} unread message(s) across ${mailboxes.length} mailbox(es).`;

    return {
      generated_at: this.now().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
      window_hours: windowHours,
      ai_powered: true,
      headline,
      stats: {
        unread_total: unreadTotal,
        action_required_count: actionRequired.length,
        bills_and_alerts_count: billsAndAlerts.length,
        overdue_shared_count: overdueSharedCount,
        noise_filtered_count: noiseFilteredCount,
      },
      action_required: actionRequired.slice(0, 10),
      bills_and_alerts: billsAndAlerts.slice(0, 10),
      shared_mailbox_health: sharedHealth,
    };
  }

  chat(organizationId: number, viewer: MailboxViewer, input: MailAiChatInput): MailAiChatResponse {
    if (input.confirm_action?.type === 'archive_messages') {
      const grouped = new Map<number, number[]>();
      for (const item of input.confirm_action.items) {
        const list = grouped.get(item.mailbox_id) ?? [];
        list.push(item.message_id);
        grouped.set(item.mailbox_id, list);
      }
      let appliedCount = 0;
      for (const [mailboxId, messageIds] of grouped.entries()) {
        const res = mockMailboxStore.updateMessages(organizationId, mailboxId, viewer, messageIds, {
          placement: 'archive',
        });
        if (res.ok) appliedCount += res.value.updated;
      }
      return {
        reply: `Archived ${appliedCount} message(s) from your inbox.`,
        ai_powered: true,
        citations: [],
        suggested_draft: null,
        action_preview: null,
        action_applied: { type: 'archive_messages', applied_count: appliedCount },
      };
    }

    const { items } = this.collectInboxItems(organizationId, viewer, input.mailbox_id);
    const inbound = items.filter(item => item.direction === 'inbound');
    const toCitation = (item: InboxItem): MailAiChatCitation => ({
      mailbox_id: item.mailbox_id,
      mailbox_address: item.mailbox_address,
      message_id: item.id,
      thread_id: item.thread_id,
      from: formatFrom(item.from),
      subject: item.subject,
      snippet: item.snippet,
      received_at: item.created_at,
    });

    if (archiveAskPattern.test(input.message)) {
      const candidates = inbound.filter(item => promoPattern.test(`${item.subject} ${item.snippet}`));
      const targets = (candidates.length > 0 ? candidates : inbound.slice(-2)).slice(0, 10);
      const preview: MailAiChatActionPreview | null =
        targets.length > 0
          ? {
              type: 'archive_messages',
              count: targets.length,
              summary: `Ready to archive ${targets.length} low-priority notification(s). Nothing moves until you confirm.`,
              items: targets.map(item => ({
                mailbox_id: item.mailbox_id,
                message_id: item.id,
                subject: item.subject,
              })),
            }
          : null;
      return {
        reply:
          targets.length > 0
            ? `Found ${targets.length} promotional or notification thread(s) ready for archive. Review the preview below to confirm.`
            : 'No promotional notifications matched for archiving right now.',
        ai_powered: true,
        citations: targets.slice(0, 3).map(toCitation),
        suggested_draft: null,
        action_preview: preview,
        action_applied: null,
      };
    }

    if (draftAskPattern.test(input.message) && inbound[0]) {
      const target = inbound[0];
      const subject = target.subject.startsWith('Re:') ? target.subject : `Re: ${target.subject}`;
      return {
        reply: `Here is a concise reply draft for "${target.subject}". You can open it directly in the composer and edit before sending.`,
        ai_powered: true,
        citations: [toCitation(target)],
        suggested_draft: {
          mailbox_id: target.mailbox_id,
          reply_to_message_id: target.id,
          to: target.from.address,
          subject,
          body: `Hi ${target.from.name || 'there'},\n\nThank you for your email regarding "${target.subject}". We have reviewed the details and will follow up with next steps today.\n\nBest regards`,
        },
        action_preview: null,
        action_applied: null,
      };
    }

    if (billPattern.test(input.message)) {
      const bills = inbound.filter(item => billPattern.test(`${item.subject} ${item.snippet}`));
      const matched = (bills.length > 0 ? bills : inbound.slice(0, 2)).slice(0, 5);
      return {
        reply:
          bills.length > 0
            ? `Found ${bills.length} billing or alert email(s) across your mailboxes.`
            : 'No recent billing or invoice emails matched, showing your latest inbound mail for reference.',
        ai_powered: true,
        citations: matched.map(toCitation),
        suggested_draft: null,
        action_preview: null,
        action_applied: null,
      };
    }

    const top = inbound.slice(0, 3);
    return {
      reply:
        top.length > 0
          ? `You have ${inbound.filter(i => !i.read).length} unread inbound message(s). Here are the top threads to review:`
          : 'Your readable mailboxes currently have no inbound threads matching that query.',
      ai_powered: true,
      citations: top.map(toCitation),
      suggested_draft: null,
      action_preview: null,
      action_applied: null,
    };
  }

  reset(): void {
    this.botSettingsMap.clear();
  }
}

export const mockAiCopilotStore = new MockAiCopilotStore();
