import { createMailUiAgent } from '../../../../packages/mail-ui/src/primitives/inbox-behaviors.ts';
import { detectProviderFromEmail } from '../../../../packages/mail-ui/src/providers.ts';
import { buildReplyPayload } from '../../../../packages/mail-ui/src/selectors.ts';
import type { MailUiAccount, MailUiMessage, WorkspaceMode } from '../../../../packages/mail-ui/src/types.ts';
import type { CachedMailMessage } from '../shared/ipc-channels.ts';
import {
  ACTION_PATTERN,
  BILL_PATTERN,
  NOISE_PATTERN,
  buildLocalBriefing,
  buildQuickDraftText,
  extractAmountLabel,
  type BriefingAccountRef,
  type BriefingActionItem,
  type BriefingBillItem,
  type BriefingNoiseItem,
  type MailBriefingSnapshot,
} from './local-briefing.ts';

export {
  buildLocalBriefing,
  type BriefingAccountRef,
  type BriefingActionItem,
  type BriefingBillItem,
  type BriefingNoiseItem,
  type MailBriefingSnapshot,
};

export interface AiMailCitation {
  messageId: string;
  accountId: string;
  accountEmail: string;
  workspace: WorkspaceMode;
  subject: string;
  from: string;
  snippet: string;
  receivedAt: string;
}

export interface AiBulkArchivePreview {
  dryRun: true;
  reason: string;
  messageIds: string[];
  subjects: string[];
  count: number;
}

export interface AiReplyDraftSuggestion {
  messageId: string;
  accountId: string;
  fromEmail: string;
  to: string[];
  subject: string;
  bodyText: string;
}

export interface AiMailChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiMailChatResponse {
  answer: string;
  source: 'live' | 'local';
  citations: AiMailCitation[];
  archivePreview: AiBulkArchivePreview | null;
  replyDraftSuggestion: AiReplyDraftSuggestion | null;
  agentSnapshot?: {
    mode: WorkspaceMode;
    unreadTotal: number;
    visibleCount: number;
  };
}

const ARCHIVE_QUERY_PATTERN = /归档|清理|降噪|archive|clean\s*up|bulk|批量/i;
const DRAFT_QUERY_PATTERN = /起草|草稿|回复|怎么回|draft|reply/i;
const BILL_QUERY_PATTERN = /账单|发票|收据|多少钱|费用|cloudflare|invoice|receipt|bill/i;
const IMPORTANT_QUERY_PATTERN = /重要|紧急|今天|今日|待办|汇报|未读|important|urgent|today|brief|unread/i;

function toUiModels(
  messages: readonly CachedMailMessage[],
  accounts: readonly BriefingAccountRef[]
): { uiAccounts: MailUiAccount[]; uiMessages: MailUiMessage[]; acctMap: Map<string, BriefingAccountRef> } {
  const acctMap = new Map(accounts.map((a) => [a.id, a]));
  const uiAccounts: MailUiAccount[] = accounts.map((a) => ({
    id: a.id,
    email: a.email,
    displayName: a.displayName,
    providerId: a.providerId ?? detectProviderFromEmail(a.email)?.preset.id ?? 'custom',
    kind: a.workspace === 'work' ? 'hosted' : 'external',
    mode: a.workspace,
    unreadCount: a.unreadCount ?? 0,
    syncStatus: 'synced',
    canSend: true,
  }));
  const uiMessages: MailUiMessage[] = messages
    .filter((m) => m.placement !== 'trash')
    .map((m) => ({
      id: String(m.id),
      threadId: String(m.threadId),
      accountId: m.accountId,
      accountEmail: acctMap.get(m.accountId)?.email,
      from: m.from,
      to: m.to,
      cc: m.cc,
      subject: m.subject,
      snippet: m.snippet,
      bodyText: m.bodyText,
      receivedAt: m.createdAt,
      read: m.read,
      starred: m.starred,
      archived: m.placement === 'archive',
      attachmentCount: m.attachmentCount,
    }));
  return { uiAccounts, uiMessages, acctMap };
}

function tokenizeQuery(input: string): string[] {
  const lower = input.toLowerCase().trim();
  const stopWords = new Set([
    'the', 'what', 'which', 'show', 'find', 'check', 'all', 'for', 'my', 'me', 'please',
    '今天', '今日', '有哪些', '有什么', '帮我', '查看', '查一下', '查', '一下', '的', '了', '吗', '邮件',
  ]);
  const tokens = new Set<string>();
  for (const word of lower.match(/[a-z0-9][a-z0-9._+-]*/g) ?? []) {
    if (word.length >= 2 && !stopWords.has(word)) tokens.add(word);
  }
  for (const run of lower.match(/[\u4e00-\u9fff]+/g) ?? []) {
    const cleaned = run.replace(/今天|今日|有哪些|有什么|帮我|查看|查一下|邮件|请问/g, '');
    if (!cleaned) continue;
    for (let i = 0; i < cleaned.length; i += 1) {
      if (i + 1 < cleaned.length) {
        const bg = cleaned.slice(i, i + 2);
        if (!stopWords.has(bg)) tokens.add(bg);
      } else if (cleaned.length === 1 && !stopWords.has(cleaned)) {
        tokens.add(cleaned);
      }
    }
  }
  return Array.from(tokens);
}

export function runLocalAiMailChat(
  query: string,
  messages: readonly CachedMailMessage[],
  accounts: readonly BriefingAccountRef[],
  _history: readonly AiMailChatTurn[] = []
): AiMailChatResponse {
  const trimmed = query.trim();
  const { uiAccounts, uiMessages, acctMap } = toUiModels(messages, accounts);
  const agent = createMailUiAgent({ accounts: uiAccounts, messages: uiMessages, initialMode: 'work' });
  const activeMessages = messages.filter((m) => m.placement === 'default');

  const toCitation = (msg: CachedMailMessage): AiMailCitation => {
    const acct = acctMap.get(msg.accountId);
    return {
      messageId: String(msg.id),
      accountId: msg.accountId,
      accountEmail: acct?.email ?? msg.to[0] ?? 'mailbox@zmail.im',
      workspace: acct?.workspace ?? 'work',
      subject: msg.subject,
      from: msg.from,
      snippet: msg.snippet || msg.bodyText.slice(0, 120),
      receivedAt: msg.createdAt,
    };
  };

  try {
    if (ARCHIVE_QUERY_PATTERN.test(trimmed)) {
      const candidates = activeMessages.filter((m) => {
        const blob = `${m.subject} ${m.from} ${m.snippet} ${m.bodyText}`;
        return !m.starred && (NOISE_PATTERN.test(blob) || m.read);
      });
      const preview: AiBulkArchivePreview | null =
        candidates.length > 0
          ? {
              dryRun: true,
              reason: '识别到低优通知/已读邮件（Dry-Run 预览，点击确认前不会修改邮件状态）',
              messageIds: candidates.map((m) => String(m.id)),
              subjects: candidates.slice(0, 5).map((m) => m.subject),
              count: candidates.length,
            }
          : null;
      return {
        answer: preview
          ? `已为您生成批量归档预览：共匹配 ${preview.count} 封通知/低优邮件。请核对下方预览并点击「确认一键归档」。`
          : '当前收件箱非常干净，没有需要批量归档的订阅或通知邮件。',
        source: 'local',
        citations: candidates.slice(0, 5).map(toCitation),
        archivePreview: preview,
        replyDraftSuggestion: null,
        agentSnapshot: agent.snapshot(),
      };
    }

    const terms = tokenizeQuery(trimmed);
    let scored = activeMessages
      .map((msg) => {
        const subject = msg.subject.toLowerCase();
        const from = msg.from.toLowerCase();
        const body = `${msg.snippet} ${msg.bodyText}`.toLowerCase();
        let score = 0;
        for (const term of terms) {
          if (subject.includes(term)) score += 6;
          if (from.includes(term)) score += 5;
          if (body.includes(term)) score += 2;
        }
        if (BILL_QUERY_PATTERN.test(trimmed) && BILL_PATTERN.test(`${subject} ${from} ${body}`)) score += 8;
        if (IMPORTANT_QUERY_PATTERN.test(trimmed) && (!msg.read || msg.starred || ACTION_PATTERN.test(`${subject} ${body}`))) {
          score += msg.starred ? 7 : 4;
        }
        return { msg, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || Date.parse(b.msg.createdAt) - Date.parse(a.msg.createdAt));

    if (scored.length === 0) {
      scored = activeMessages
        .slice()
        .sort((a, b) => Number(b.starred) - Number(a.starred) || Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 3)
        .map((msg) => ({ msg, score: 1 }));
    }

    const topMessages = scored.slice(0, 4).map((s) => s.msg);
    const firstHit = topMessages[0];
    if (firstHit) agent.act({ type: 'focus_message', messageId: String(firstHit.id) });

    let replyDraftSuggestion: AiReplyDraftSuggestion | null = null;
    if (firstHit && (DRAFT_QUERY_PATTERN.test(trimmed) || IMPORTANT_QUERY_PATTERN.test(trimmed))) {
      const uiTarget = uiMessages.find((m) => m.id === String(firstHit.id));
      const payload = uiTarget ? buildReplyPayload(uiTarget, uiAccounts, 'reply') : null;
      if (payload) {
        replyDraftSuggestion = {
          messageId: String(firstHit.id),
          accountId: payload.fromAccountId,
          fromEmail: payload.fromEmail,
          to: payload.to,
          subject: payload.subject,
          bodyText: buildQuickDraftText(firstHit.subject, firstHit.from),
        };
      }
    }

    const amounts = topMessages
      .map((m) => extractAmountLabel(`${m.subject} ${m.bodyText}`))
      .filter((v): v is string => Boolean(v));
    const amountNote = amounts.length > 0 ? ` 检测到账单金额：${amounts.join('、')}。` : '';
    const summaryLines = topMessages.map(
      (m, idx) => `${idx + 1}. 《${m.subject}》 (${m.from})${m.read ? '' : ' [未读]'}`
    );

    return {
      answer:
        topMessages.length > 0
          ? `跨 ${accounts.length} 个已连接账号检索到 ${scored.length} 封相关邮件：${amountNote}\n${summaryLines.join('\n')}`
          : '当前离线索引中没有匹配的邮件。',
      source: 'local',
      citations: topMessages.map(toCitation),
      archivePreview: null,
      replyDraftSuggestion,
      agentSnapshot: agent.snapshot(),
    };
  } finally {
    agent.destroy();
  }
}
