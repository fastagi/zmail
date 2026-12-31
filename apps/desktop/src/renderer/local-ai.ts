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

const ARCHIVE_QUERY_PATTERN = /\u5f52\u6863|\u6e05\u7406|\u964d\u566a|archive|clean\s*up|bulk|\u6279\u91cf/i;
const DRAFT_QUERY_PATTERN = /\u8d77\u8349|\u8349\u7a3f|\u56de\u590d|\u600e\u4e48\u56de|draft|reply/i;
const BILL_QUERY_PATTERN = /\u8d26\u5355|\u53d1\u7968|\u6536\u636e|\u591a\u5c11\u94b1|\u8d39\u7528|cloudflare|invoice|receipt|bill/i;
const IMPORTANT_QUERY_PATTERN = /\u91cd\u8981|\u7d27\u6025|\u4eca\u5929|\u4eca\u65e5|\u5f85\u529e|\u6c47\u62a5|\u672a\u8bfb|important|urgent|today|brief|unread/i;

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
    '\u4eca\u5929', '\u4eca\u65e5', '\u6709\u54ea\u4e9b', '\u6709\u4ec0\u4e48', '\u5e2e\u6211', '\u67e5\u770b', '\u67e5\u4e00\u4e0b', '\u67e5', '\u4e00\u4e0b', '\u7684', '\u4e86', '\u5417', '\u90ae\u4ef6',
  ]);
  const tokens = new Set<string>();
  for (const word of lower.match(/[a-z0-9][a-z0-9._+-]*/g) ?? []) {
    if (word.length >= 2 && !stopWords.has(word)) tokens.add(word);
  }
  for (const run of lower.match(/[\u4e00-\u9fff]+/g) ?? []) {
    const cleaned = run.replace(/\u4eca\u5929|\u4eca\u65e5|\u6709\u54ea\u4e9b|\u6709\u4ec0\u4e48|\u5e2e\u6211|\u67e5\u770b|\u67e5\u4e00\u4e0b|\u90ae\u4ef6|\u8bf7\u95ee/g, '');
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
              reason: '\u8bc6\u522b\u5230\u4f4e\u4f18\u901a\u77e5/\u5df2\u8bfb\u90ae\u4ef6\uff08Dry-Run \u9884\u89c8\uff0c\u70b9\u51fb\u786e\u8ba4\u524d\u4e0d\u4f1a\u4fee\u6539\u90ae\u4ef6\u72b6\u6001\uff09',
              messageIds: candidates.map((m) => String(m.id)),
              subjects: candidates.slice(0, 5).map((m) => m.subject),
              count: candidates.length,
            }
          : null;
      return {
        answer: preview
          ? `\u5df2\u4e3a\u60a8\u751f\u6210\u6279\u91cf\u5f52\u6863\u9884\u89c8\uff1a\u5171\u5339\u914d ${preview.count} \u5c01\u901a\u77e5/\u4f4e\u4f18\u90ae\u4ef6\u3002\u8bf7\u6838\u5bf9\u4e0b\u65b9\u9884\u89c8\u5e76\u70b9\u51fb\u300c\u786e\u8ba4\u4e00\u952e\u5f52\u6863\u300d\u3002`
          : '\u5f53\u524d\u6536\u4ef6\u7bb1\u975e\u5e38\u5e72\u51c0\uff0c\u6ca1\u6709\u9700\u8981\u6279\u91cf\u5f52\u6863\u7684\u8ba2\u9605\u6216\u901a\u77e5\u90ae\u4ef6\u3002',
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
    const amountNote = amounts.length > 0 ? ` \u68c0\u6d4b\u5230\u8d26\u5355\u91d1\u989d\uff1a${amounts.join('、')}\u3002` : '';
    const summaryLines = topMessages.map(
      (m, idx) => `${idx + 1}. \u300a${m.subject}\u300b (${m.from})${m.read ? '' : ' [\u672a\u8bfb]'}`
    );

    return {
      answer:
        topMessages.length > 0
          ? `\u8de8 ${accounts.length} \u4e2a\u5df2\u8fde\u63a5\u8d26\u53f7\u68c0\u7d22\u5230 ${scored.length} \u5c01\u76f8\u5173\u90ae\u4ef6\uff1a${amountNote}\n${summaryLines.join('\n')}`
          : '\u5f53\u524d\u79bb\u7ebf\u7d22\u5f15\u4e2d\u6ca1\u6709\u5339\u914d\u7684\u90ae\u4ef6\u3002',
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
