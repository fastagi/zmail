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
  /invoice|receipt|billing|bill|payment|statement|subscription|cloudflare|aws|stripe|\u8d26\u5355|\u53d1\u7968|\u6536\u636e|\u7eed\u8d39|\u6263\u6b3e|\u8d39\u7528/i;
export const NOISE_PATTERN =
  /unsubscribe|newsletter|digest|weekly|promo|marketing|noreply|no-reply|release-bot|notification|\u8ba2\u9605|\u5468\u62a5|\u63a8\u5e7f|\u9000\u8ba2|\u901a\u77e5/i;
export const ACTION_PATTERN =
  /urgent|action required|approve|approval|review|deadline|contract|sign|sla|escalat|asap|qa|\u7d27\u6025|\u8bf7\u786e\u8ba4|\u5ba1\u6279|\u5f85\u529e|\u622a\u6b62|\u5408\u540c|\u56de\u590d|\u7b7e\u7f72/i;

export function extractAmountLabel(text: string): string | null {
  const match =
    text.match(/(?:USD|CNY|RMB|\$|¥|€|£)\s?\d[\d,]*(?:\.\d{1,2})?/i) ??
    text.match(/\d[\d,]*(?:\.\d{1,2})?\s*(?:\u7f8e\u5143|\u5143|USD|CNY|RMB)/i);
  return match ? match[0].trim() : null;
}

export function buildQuickDraftText(subject: string, sender: string): string {
  const senderLabel = sender.split('@')[0] || sender;
  return `Hi ${senderLabel},\n\n\u5df2\u6536\u5230\u5173\u4e8e\u300c${subject}\u300d\u7684\u90ae\u4ef6\uff0c\u6211\u5df2\u5ba1\u9605\u5173\u952e\u5185\u5bb9\u5e76\u5c06\u6309\u8ba1\u5212\u63a8\u8fdb\uff0c\u7a0d\u540e\u540c\u6b65\u5177\u4f53\u8fdb\u5c55\u3002\n\nBest,\nZmail Desktop`;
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
        category: /newsletter|digest|weekly|\u8ba2\u9605|\u5468\u62a5/i.test(blob) ? 'newsletter' : 'notification',
      });
      continue;
    }

    if (!msg.read || msg.starred || ACTION_PATTERN.test(blob)) {
      const isUrgent = msg.starred || /urgent|asap|sla|deadline|\u7d27\u6025|\u7acb\u5373|\u622a\u6b62/i.test(blob);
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
        reason: isUrgent ? '\u661f\u6807/\u7d27\u6025\u65f6\u6548\u4e8b\u9879\uff0c\u5efa\u8bae\u4f18\u5148\u56de\u590d' : '\u672a\u8bfb\u6838\u5fc3\u6765\u4fe1\uff0c\u9700\u8981\u786e\u8ba4\u8ddf\u8fdb',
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
      ? `\u4eca\u65e5\u5171\u6709 ${actionCount} \u9879\u4f18\u5148\u5f85\u529e\u3001${billsAndAlerts.length} \u7b14\u8d26\u5355\u63d0\u9192\uff0c\u5df2\u4e3a\u60a8\u81ea\u52a8\u964d\u566a ${noiseFiltered.length} \u5c01\u901a\u77e5\u90ae\u4ef6\u3002`
      : `\u6536\u4ef6\u7bb1\u72b6\u6001\u5065\u5eb7\uff1a${unread.length} \u5c01\u672a\u8bfb\u90ae\u4ef6\uff0c\u5171\u4eab\u5de5\u4f5c\u90ae\u7bb1 SLA \u8fbe\u6807\u7387 ${slaHealthyPercent}%\u3002`;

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
      statusLabel: overdueCount === 0 ? 'SLA \u5168\u90e8\u8fbe\u6807 (<4h)' : `${overdueCount} \u5c01\u5de5\u4f5c\u90ae\u4ef6\u8d85 4h \u5f85\u54cd\u5e94`,
    },
    noiseFiltered: noiseFiltered.slice(0, 10),
  };
}
