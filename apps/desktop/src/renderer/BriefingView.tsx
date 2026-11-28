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
    <section className="briefing-view" aria-label="今日参谋汇报 Morning Briefing">
      <div className="briefing-hero">
        <div>
          <div className="briefing-eyebrow">
            <span>AI CHIEF-OF-STAFF BRIEFING · 今日参谋汇报</span>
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
            onClick={() => onAskCopilot('今天有哪些重要邮件？帮我按优先级梳理')}
          >
            ✨ 深入追问 AI (⌘J)
          </button>
          <button type="button" className="btn-primary" disabled={isRefreshing} onClick={onRefresh}>
            {isRefreshing ? '刷新中…' : '刷新汇报'}
          </button>
        </div>
      </div>

      <div className="briefing-kpi-grid">
        <article className="kpi-card urgent">
          <span className="kpi-label">Action Required · 待处理要务</span>
          <strong className="kpi-value">{briefing.kpis.actionRequiredCount}</strong>
          <span className="kpi-sub">未读总计 {briefing.kpis.unreadCount} 封</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Bills & Alerts · 账单与提醒</span>
          <strong className="kpi-value">{briefing.kpis.billsAndAlertsCount}</strong>
          <span className="kpi-sub">自动提取发票与订阅金额</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Shared Mailbox SLA · 响应健康度</span>
          <strong className="kpi-value">{briefing.kpis.slaHealthyPercent}%</strong>
          <span className="kpi-sub">{briefing.sharedSla.statusLabel}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Noise Filtered · 已识别降噪</span>
          <strong className="kpi-value">{briefing.kpis.noiseFilteredCount}</strong>
          <span className="kpi-sub">订阅周报与机器通知</span>
        </article>
      </div>

      <div className="briefing-columns">
        <div className="briefing-panel">
          <div className="briefing-panel-header">
            <strong>优先待办事项 (Action Required)</strong>
            <span className="status-pill">{briefing.actionItems.length} 项</span>
          </div>
          {briefing.actionItems.length === 0 ? (
            <p className="briefing-empty">所有高优邮件均已处理完毕。</p>
          ) : (
            <div className="briefing-item-list">
              {briefing.actionItems.map((item) => (
                <div key={item.id} className="briefing-action-card">
                  <div className="briefing-card-top">
                    <span className={`priority-tag ${item.priority}`}>
                      {item.priority === 'urgent' ? '紧急 SLA' : '待跟进'}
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
                      查看原邮件
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => onDraftReply(toDraftSuggestion(item))}
                    >
                      AI 起草回复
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
              <strong>账单与财务提醒 (Bills & Alerts)</strong>
              <span className="status-pill">{briefing.billsAndAlerts.length} 笔</span>
            </div>
            {briefing.billsAndAlerts.length === 0 ? (
              <p className="briefing-empty">近期没有新的账单或扣款提醒。</p>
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
              <strong>订阅与低优通知 (Noise Filtered)</strong>
              {noiseIds.length > 0 && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => onArchiveNoise(noiseIds)}
                >
                  一键归档 ({noiseIds.length})
                </button>
              )}
            </div>
            {briefing.noiseFiltered.length === 0 ? (
              <p className="briefing-empty">暂无待清理的营销或通知邮件。</p>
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
