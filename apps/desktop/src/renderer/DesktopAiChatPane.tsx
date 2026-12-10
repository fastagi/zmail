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
  '\u4eca\u5929\u6709\u54ea\u4e9b\u91cd\u8981\u90ae\u4ef6\uff1f',
  '\u67e5 Cloudflare \u8d26\u5355',
  '\u9884\u89c8\u5f52\u6863\u6240\u6709\u8ba2\u9605\u901a\u77e5\u90ae\u4ef6',
  '\u5e2e\u6211\u8d77\u8349\u6700\u65b0\u5f85\u529e\u56de\u590d',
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
        '\u6211\u662f Zmail AI \u90ae\u4ef6\u53c2\u8c0b\uff08\u652f\u6301\u5728\u7ebf /v1 \u4e0e 100% \u79bb\u7ebf\u672c\u5730\u68c0\u7d22\uff09\u3002\u60a8\u53ef\u4ee5\u8de8\u5168\u90e8\u5df2\u8fde\u63a5\u4e2a\u4eba/\u5de5\u4f5c\u90ae\u7bb1\u67e5\u8d26\u5355\u3001\u7b5b\u7d27\u6025\u90ae\u4ef6\u3001\u9884\u89c8\u6279\u91cf\u5f52\u6863\u6216\u4e00\u952e\u8d77\u8349\u56de\u590d\u3002',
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
          <strong>{'✨ Zmail AI \u53c2\u8c0b'}</strong>
          <span className="ai-copilot-sub">{'\u8de8'} {accounts.length} {'\u4e2a\u90ae\u7bb1 · ⌘J'}</span>
        </div>
        <button type="button" className="btn-ghost" onClick={onClose}>
          {'\u6536\u8d77'}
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
                  {'Dry-Run \u6279\u91cf\u5f52\u6863\u9884\u89c8\uff08\u5171'} {entry.archivePreview.count} {'\u5c01\uff09'}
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
                  {entry.archiveApplied ? '✓ \u5df2\u5b8c\u6210\u5f52\u6863' : `\u786e\u8ba4\u4e00\u952e\u5f52\u6863 (${entry.archivePreview.count})`}
                </button>
              </div>
            )}

            {entry.replyDraftSuggestion && (
              <div className="ai-action-box">
                <div className="ai-action-title">{'AI \u5efa\u8bae\u56de\u590d\u8349\u7a3f ·'} {entry.replyDraftSuggestion.subject}</div>
                <div className="ai-draft-preview">{entry.replyDraftSuggestion.bodyText}</div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => onOpenReplyDraft(entry.replyDraftSuggestion!)}
                >
                  {'\u4e00\u952e\u586b\u5165\u5199\u4fe1\u7a97\u53e3 (Compose)'}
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
          placeholder={'\u95ee\u4efb\u4f55\u90ae\u4ef6\u95ee\u9898\uff0c\u5982\uff1a\u67e5\u53d1\u7968\u3001\u8c01\u8fd8\u6ca1\u56de\u590d\u6211...'}
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="btn-primary" disabled={busy || !input.trim()}>
          {busy ? '\u601d\u8003\u4e2d' : '\u53d1\u9001'}
        </button>
      </form>
    </aside>
  );
}
