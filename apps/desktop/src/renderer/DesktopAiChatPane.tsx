import { useEffect, useState } from 'react';
import {
  sendAiMailChatOnV1,
  type AiBulkArchivePreview,
  type AiMailChatResponse,
  type AiMailChatTurn,
  type AiMailCitation,
  type AiReplyDraftSuggestion,
  type DesktopAccountConfig,
} from './api.ts';
import type { CachedMailMessage } from '../shared/ipc-channels.ts';

export interface DesktopAiChatPaneProps {
  open: boolean;
  accounts: readonly DesktopAccountConfig[];
  messages: readonly CachedMailMessage[];
  activeApiBaseUrl: string;
  activeOrgId?: string;
  getBearerToken: () => Promise<string | null>;
  externalPrompt: { id: number; text: string } | null;
  onClose: () => void;
  onSelectCitation: (citation: AiMailCitation) => void;
  onConfirmBulkArchive: (messageIds: string[]) => void;
  onOpenReplyDraft: (draft: AiReplyDraftSuggestion) => void;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  source?: 'live' | 'local';
  citations?: AiMailCitation[];
  archivePreview?: AiBulkArchivePreview | null;
  archiveApplied?: boolean;
  replyDraftSuggestion?: AiReplyDraftSuggestion | null;
}

const QUICK_PROMPTS = [
  '今天有哪些重要邮件？',
  '查 Cloudflare 账单',
  '预览归档所有订阅通知邮件',
  '帮我起草最新待办回复',
] as const;

export function DesktopAiChatPane({
  open,
  accounts,
  messages,
  activeApiBaseUrl,
  activeOrgId,
  getBearerToken,
  externalPrompt,
  onClose,
  onSelectCitation,
  onConfirmBulkArchive,
  onOpenReplyDraft,
}: DesktopAiChatPaneProps) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [entries, setEntries] = useState<ChatEntry[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        '我是 Zmail AI 邮件参谋（支持在线 /v1 与 100% 离线本地检索）。您可以跨全部已连接个人/工作邮箱查账单、筛紧急邮件、预览批量归档或一键起草回复。',
      source: 'local',
    },
  ]);

  const submitQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || busy) return;
    const userEntry: ChatEntry = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: question,
    };
    setEntries((prev) => [...prev, userEntry]);
    setInput('');
    setBusy(true);

    try {
      const history: AiMailChatTurn[] = entries
        .slice(-6)
        .map((e) => ({ role: e.role, content: e.content }));
      const token = await getBearerToken();
      const response: AiMailChatResponse = await sendAiMailChatOnV1({
        apiBaseUrl: activeApiBaseUrl,
        bearerToken: token,
        organizationId: activeOrgId,
        message: question,
        history,
        fallbackMessages: messages,
        fallbackAccounts: accounts,
      });
      setEntries((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: response.answer,
          source: response.source,
          citations: response.citations,
          archivePreview: response.archivePreview,
          replyDraftSuggestion: response.replyDraftSuggestion,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (externalPrompt && externalPrompt.text.trim()) {
      void submitQuestion(externalPrompt.text);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalPrompt?.id]);

  if (!open) return null;

  return (
    <aside className="ai-copilot-pane" aria-label="AI Mail Chat Copilot">
      <div className="ai-copilot-header">
        <div>
          <strong>✨ Zmail AI 参谋</strong>
          <span className="ai-copilot-sub">跨 {accounts.length} 个邮箱 · ⌘J</span>
        </div>
        <button type="button" className="btn-ghost" onClick={onClose}>
          收起
        </button>
      </div>

      <div className="ai-quick-chips">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="ai-chip"
            disabled={busy}
            onClick={() => void submitQuestion(prompt)}
          >
            {prompt}
          </button>
        ))}
      </div>

      <div className="ai-chat-feed">
        {entries.map((entry) => (
          <div key={entry.id} className={`ai-bubble ${entry.role}`}>
            <div className="ai-bubble-text">{entry.content}</div>

            {entry.citations && entry.citations.length > 0 && (
              <div className="ai-citation-list">
                {entry.citations.map((cit) => (
                  <button
                    key={`${cit.accountId}-${cit.messageId}`}
                    type="button"
                    className="ai-citation-pill"
                    title={`${cit.accountEmail} · ${cit.from}`}
                    onClick={() => onSelectCitation(cit)}
                  >
                    <span>📨 {cit.workspace === 'work' ? 'Work' : 'Personal'}</span>
                    <span className="ai-citation-subject">{cit.subject}</span>
                  </button>
                ))}
              </div>
            )}

            {entry.archivePreview && (
              <div className="ai-action-box">
                <div className="ai-action-title">
                  Dry-Run 批量归档预览（共 {entry.archivePreview.count} 封）
                </div>
                <div className="ai-action-sub">{entry.archivePreview.reason}</div>
                <ul className="ai-preview-list">
                  {entry.archivePreview.subjects.map((subj, idx) => (
                    <li key={`${entry.id}-s-${idx}`}>{subj}</li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={entry.archiveApplied}
                  onClick={() => {
                    onConfirmBulkArchive(entry.archivePreview!.messageIds);
                    setEntries((prev) =>
                      prev.map((item) =>
                        item.id === entry.id ? { ...item, archiveApplied: true } : item
                      )
                    );
                  }}
                >
                  {entry.archiveApplied ? '✓ 已完成归档' : `确认一键归档 (${entry.archivePreview.count})`}
                </button>
              </div>
            )}

            {entry.replyDraftSuggestion && (
              <div className="ai-action-box">
                <div className="ai-action-title">AI 建议回复草稿 · {entry.replyDraftSuggestion.subject}</div>
                <div className="ai-draft-preview">{entry.replyDraftSuggestion.bodyText}</div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => onOpenReplyDraft(entry.replyDraftSuggestion!)}
                >
                  一键填入写信窗口 (Compose)
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <form
        className="ai-chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(input);
        }}
      >
        <input
          type="text"
          aria-label="Ask Zmail AI Copilot"
          placeholder="问任何邮件问题，如：查发票、谁还没回复我..."
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="btn-primary" disabled={busy || !input.trim()}>
          {busy ? '思考中' : '发送'}
        </button>
      </form>
    </aside>
  );
}
