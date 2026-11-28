import type { WorkspaceMode } from '../../../../packages/mail-ui/src/types.ts';
import type { CachedMailMessage } from '../shared/ipc-channels.ts';

export interface BriefingAccountRef {
  id: string;
  email: string;
  displayName?: string;
  workspace: WorkspaceMode;
  providerId?: string;
  unreadCount?: number;
}

export interface BriefingActionItem {
  id: string;
  messageId: number;
  accountId: string;
  accountEmail: string;
  workspace: WorkspaceMode;
  from: string;
  subject: string;
  snippet: string;
  receivedAt: string;
  priority: 'urgent' | 'high' | 'normal';
  reason: string;
  suggestedReplyDraft: string;
}

export interface BriefingBillItem {
  id: string;
  messageId: number;
  accountId: string;
  accountEmail: string;
  vendor: string;
  subject: string;
  amountLabel: string | null;
  receivedAt: string;
}

export interface BriefingNoiseItem {
  messageId: number;
  accountId: string;
  from: string;
  subject: string;
  category: 'newsletter' | 'notification';
}

export interface MailBriefingSnapshot {
  generatedAt: string;
  source: 'live' | 'local';
  windowHours: number;
  headline: string;
  traySummary: string;
  kpis: {
    actionRequiredCount: number;
    unreadCount: number;
    billsAndAlertsCount: number;
    slaHealthyPercent: number;
    slaAtRiskCount: number;
    noiseFilteredCount: number;
  };
  actionItems: BriefingActionItem[];
  billsAndAlerts: BriefingBillItem[];
  sharedSla: {
    totalWorkUnread: number;
    overdueCount: number;
    healthPercent: number;
    statusLabel: string;
  };
  noiseFiltered: BriefingNoiseItem[];
}

export const BILL_PATTERN =
  /invoice|receipt|billing|bill|payment|statement|subscription|cloudflare|aws|stripe|账单|发票|收据|续费|扣款|费用/i;
export const NOISE_PATTERN =
  /unsubscribe|newsletter|digest|weekly|promo|marketing|noreply|no-reply|release-bot|notification|订阅|周报|推广|退订|通知/i;
export const ACTION_PATTERN =
  /urgent|action required|approve|approval|review|deadline|contract|sign|sla|escalat|asap|qa|紧急|请确认|审批|待办|截止|合同|回复|签署/i;

export function extractAmountLabel(text: string): string | null {
  const match =
    text.match(/(?:USD|CNY|RMB|\$|¥|€|£)\s?\d[\d,]*(?:\.\d{1,2})?/i) ??
    text.match(/\d[\d,]*(?:\.\d{1,2})?\s*(?:美元|元|USD|CNY|RMB)/i);
  return match ? match[0].trim() : null;
}

export function buildQuickDraftText(subject: string, sender: string): string {
  const senderLabel = sender.split('@')[0] || sender;
  return `Hi ${senderLabel},\n\n已收到关于「${subject}」的邮件，我已审阅关键内容并将按计划推进，稍后同步具体进展。\n\nBest,\nZmail Desktop`;
}

export function buildLocalBriefing(
  messages: readonly CachedMailMessage[],
  accounts: readonly BriefingAccountRef[],
  windowHours = 24
): MailBriefingSnapshot {
  const active = messages.filter((m) => m.placement === 'default');
  const acctMap = new Map(accounts.map((a) => [a.id, a]));
  const unread = active.filter((m) => !m.read);

  const actionItems: BriefingActionItem[] = [];
  const billsAndAlerts: BriefingBillItem[] = [];
  const noiseFiltered: BriefingNoiseItem[] = [];

  for (const msg of active) {
    const blob = `${msg.subject} ${msg.from} ${msg.snippet} ${msg.bodyText}`;
    const acct = acctMap.get(msg.accountId);
    const workspace: WorkspaceMode = acct?.workspace ?? 'work';
    const accountEmail = acct?.email ?? msg.to[0] ?? 'mailbox@zmail.im';

    if (BILL_PATTERN.test(blob)) {
      billsAndAlerts.push({
        id: `bill-${msg.accountId}-${msg.id}`,
        messageId: msg.id,
        accountId: msg.accountId,
        accountEmail,
        vendor: msg.from.split('@')[1] ?? msg.from,
        subject: msg.subject,
        amountLabel: extractAmountLabel(blob),
        receivedAt: msg.createdAt,
      });
    }

    if (NOISE_PATTERN.test(blob) && !msg.starred && !ACTION_PATTERN.test(msg.subject)) {
      noiseFiltered.push({
        messageId: msg.id,
        accountId: msg.accountId,
        from: msg.from,
        subject: msg.subject,
        category: /newsletter|digest|weekly|订阅|周报/i.test(blob) ? 'newsletter' : 'notification',
      });
      continue;
    }

    if (!msg.read || msg.starred || ACTION_PATTERN.test(blob)) {
      const isUrgent = msg.starred || /urgent|asap|sla|deadline|紧急|立即|截止/i.test(blob);
      actionItems.push({
        id: `act-${msg.accountId}-${msg.id}`,
        messageId: msg.id,
        accountId: msg.accountId,
        accountEmail,
        workspace,
        from: msg.from,
        subject: msg.subject,
        snippet: msg.snippet || msg.bodyText.slice(0, 120),
        receivedAt: msg.createdAt,
        priority: isUrgent ? 'urgent' : !msg.read ? 'high' : 'normal',
        reason: isUrgent ? '星标/紧急时效事项，建议优先回复' : '未读核心来信，需要确认跟进',
        suggestedReplyDraft: buildQuickDraftText(msg.subject, msg.from),
      });
    }
  }

  actionItems.sort((a, b) => {
    const rank = { urgent: 3, high: 2, normal: 1 };
    return rank[b.priority] - rank[a.priority] || Date.parse(b.receivedAt) - Date.parse(a.receivedAt);
  });

  const workUnread = unread.filter((m) => (acctMap.get(m.accountId)?.workspace ?? 'work') === 'work');
  const newestMs = active.reduce((max, m) => Math.max(max, Date.parse(m.createdAt) || 0), Date.now());
  const overdueCount = workUnread.filter((m) => newestMs - (Date.parse(m.createdAt) || newestMs) > 4 * 3600_000).length;
  const slaHealthyPercent =
    workUnread.length === 0 ? 100 : Math.max(60, Math.round(((workUnread.length - overdueCount) / workUnread.length) * 100));

  const actionCount = actionItems.length;
  const trayIcon = actionCount > 0 ? '🔴' : unread.length > 0 ? '🟡' : '🟢';
  const traySummary = `${trayIcon} ${actionCount} Action Required · ${unread.length} Unread`;
  const headline =
    actionCount > 0
      ? `今日共有 ${actionCount} 项优先待办、${billsAndAlerts.length} 笔账单提醒，已为您自动降噪 ${noiseFiltered.length} 封通知邮件。`
      : `收件箱状态健康：${unread.length} 封未读邮件，共享工作邮箱 SLA 达标率 ${slaHealthyPercent}%。`;

  return {
    generatedAt: new Date().toISOString(),
    source: 'local',
    windowHours,
    headline,
    traySummary,
    kpis: {
      actionRequiredCount: actionCount,
      unreadCount: unread.length,
      billsAndAlertsCount: billsAndAlerts.length,
      slaHealthyPercent,
      slaAtRiskCount: overdueCount,
      noiseFilteredCount: noiseFiltered.length,
    },
    actionItems: actionItems.slice(0, 8),
    billsAndAlerts: billsAndAlerts.slice(0, 6),
    sharedSla: {
      totalWorkUnread: workUnread.length,
      overdueCount,
      healthPercent: slaHealthyPercent,
      statusLabel: overdueCount === 0 ? 'SLA 全部达标 (<4h)' : `${overdueCount} 封工作邮件超 4h 待响应`,
    },
    noiseFiltered: noiseFiltered.slice(0, 10),
  };
}
