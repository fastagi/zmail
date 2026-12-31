import type {
  AiReplyDraftSuggestion,
  BriefingActionItem,
  MailBriefingSnapshot,
} from './api.ts';

export interface BriefingViewProps {
  briefing: MailBriefingSnapshot;
  isRefreshing: boolean;
  onRefresh: () => void;
  onOpenMessage: (messageId: string, accountId: string) => void;
  onDraftReply: (draft: AiReplyDraftSuggestion) => void;
  onArchiveNoise: (messageIds: string[]) => void;
  onAskCopilot: (prompt: string) => void;
}

function toDraftSuggestion(item: BriefingActionItem): AiReplyDraftSuggestion {
  const subject = /^re:/i.test(item.subject) ? item.subject : `Re: ${item.subject}`;
  return {
    messageId: String(item.messageId),
    accountId: item.accountId,
    fromEmail: item.accountEmail,
    to: [item.from],
    subject,
    bodyText: item.suggestedReplyDraft,
  };
}

export function BriefingView({
  briefing,
  isRefreshing,
  onRefresh,
  onOpenMessage,
  onDraftReply,
  onArchiveNoise,
  onAskCopilot,
}: BriefingViewProps) {
  const noiseIds = briefing.noiseFiltered.map((n) => String(n.messageId));

  return (
    <section className="briefing-view" aria-label={'\u4eca\u65e5\u53c2\u8c0b\u6c47\u62a5 Morning Briefing'}>
      <div className="briefing-hero">
        <div>
          <div className="briefing-eyebrow">
            <span>{'AI CHIEF-OF-STAFF BRIEFING · \u4eca\u65e5\u53c2\u8c0b\u6c47\u62a5'}</span>
            <span className="status-pill">
              {briefing.source === 'live' ? 'Live /v1' : 'On-Device Smart Index'} · {briefing.windowHours}h
            </span>
          </div>
          <h1 className="briefing-headline">{briefing.headline}</h1>
        </div>
        <div className="briefing-hero-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onAskCopilot('\u4eca\u5929\u6709\u54ea\u4e9b\u91cd\u8981\u90ae\u4ef6\uff1f\u5e2e\u6211\u6309\u4f18\u5148\u7ea7\u68b3\u7406')}
          >
            {'✨ \u6df1\u5165\u8ffd\u95ee AI (⌘J)'}
          </button>
          <button type="button" className="btn-primary" disabled={isRefreshing} onClick={onRefresh}>
            {isRefreshing ? '\u5237\u65b0\u4e2d…' : '\u5237\u65b0\u6c47\u62a5'}
          </button>
        </div>
      </div>

      <div className="briefing-kpi-grid">
        <article className="kpi-card urgent">
          <span className="kpi-label">{'Action Required · \u5f85\u5904\u7406\u8981\u52a1'}</span>
          <strong className="kpi-value">{briefing.kpis.actionRequiredCount}</strong>
          <span className="kpi-sub">{'\u672a\u8bfb\u603b\u8ba1'} {briefing.kpis.unreadCount} {'\u5c01'}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">{'Bills & Alerts · \u8d26\u5355\u4e0e\u63d0\u9192'}</span>
          <strong className="kpi-value">{briefing.kpis.billsAndAlertsCount}</strong>
          <span className="kpi-sub">{'\u81ea\u52a8\u63d0\u53d6\u53d1\u7968\u4e0e\u8ba2\u9605\u91d1\u989d'}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">{'Shared Mailbox SLA · \u54cd\u5e94\u5065\u5eb7\u5ea6'}</span>
          <strong className="kpi-value">{briefing.kpis.slaHealthyPercent}%</strong>
          <span className="kpi-sub">{briefing.sharedSla.statusLabel}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">{'Noise Filtered · \u5df2\u8bc6\u522b\u964d\u566a'}</span>
          <strong className="kpi-value">{briefing.kpis.noiseFilteredCount}</strong>
          <span className="kpi-sub">{'\u8ba2\u9605\u5468\u62a5\u4e0e\u673a\u5668\u901a\u77e5'}</span>
        </article>
      </div>

      <div className="briefing-columns">
        <div className="briefing-panel">
          <div className="briefing-panel-header">
            <strong>{'\u4f18\u5148\u5f85\u529e\u4e8b\u9879 (Action Required)'}</strong>
            <span className="status-pill">{briefing.actionItems.length} {'\u9879'}</span>
          </div>
          {briefing.actionItems.length === 0 ? (
            <p className="briefing-empty">{'\u6240\u6709\u9ad8\u4f18\u90ae\u4ef6\u5747\u5df2\u5904\u7406\u5b8c\u6bd5\u3002'}</p>
          ) : (
            <div className="briefing-item-list">
              {briefing.actionItems.map((item) => (
                <div key={item.id} className="briefing-action-card">
                  <div className="briefing-card-top">
                    <span className={`priority-tag ${item.priority}`}>
                      {item.priority === 'urgent' ? '\u7d27\u6025 SLA' : '\u5f85\u8ddf\u8fdb'}
                    </span>
                    <span className="briefing-acct-tag">
                      {item.workspace === 'work' ? 'Work' : 'Personal'} · {item.accountEmail}
                    </span>
                  </div>
                  <div className="briefing-card-title">{item.subject}</div>
                  <div className="briefing-card-reason">
                    {item.from} — {item.reason}
                  </div>
                  <div className="briefing-card-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => onOpenMessage(String(item.messageId), item.accountId)}
                    >
                      {'\u67e5\u770b\u539f\u90ae\u4ef6'}
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => onDraftReply(toDraftSuggestion(item))}
                    >
                      {'AI \u8d77\u8349\u56de\u590d'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="briefing-side-stack">
          <div className="briefing-panel">
            <div className="briefing-panel-header">
              <strong>{'\u8d26\u5355\u4e0e\u8d22\u52a1\u63d0\u9192 (Bills & Alerts)'}</strong>
              <span className="status-pill">{briefing.billsAndAlerts.length} {'\u7b14'}</span>
            </div>
            {briefing.billsAndAlerts.length === 0 ? (
              <p className="briefing-empty">{'\u8fd1\u671f\u6ca1\u6709\u65b0\u7684\u8d26\u5355\u6216\u6263\u6b3e\u63d0\u9192\u3002'}</p>
            ) : (
              <div className="briefing-item-list">
                {briefing.billsAndAlerts.map((bill) => (
                  <button
                    key={bill.id}
                    type="button"
                    className="briefing-bill-row"
                    onClick={() => onOpenMessage(String(bill.messageId), bill.accountId)}
                  >
                    <div>
                      <div className="briefing-card-title">{bill.subject}</div>
                      <div className="briefing-card-reason">{bill.vendor} · {bill.accountEmail}</div>
                    </div>
                    {bill.amountLabel ? <span className="amount-pill">{bill.amountLabel}</span> : null}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="briefing-panel">
            <div className="briefing-panel-header">
              <strong>{'\u8ba2\u9605\u4e0e\u4f4e\u4f18\u901a\u77e5 (Noise Filtered)'}</strong>
              {noiseIds.length > 0 && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => onArchiveNoise(noiseIds)}
                >
                  {'\u4e00\u952e\u5f52\u6863 ('}{noiseIds.length})
                </button>
              )}
            </div>
            {briefing.noiseFiltered.length === 0 ? (
              <p className="briefing-empty">{'\u6682\u65e0\u5f85\u6e05\u7406\u7684\u8425\u9500\u6216\u901a\u77e5\u90ae\u4ef6\u3002'}</p>
            ) : (
              <div className="briefing-item-list">
                {briefing.noiseFiltered.map((noise) => (
                  <div key={`${noise.accountId}-${noise.messageId}`} className="briefing-noise-row">
                    <span className="status-pill">{noise.category}</span>
                    <span className="briefing-noise-subject">{noise.subject}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
