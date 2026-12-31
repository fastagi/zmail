import type { UnreadOtpSummary } from '../main/otp-extractor.ts';

export interface DesktopTopbarProps {
  surface: 'inbox' | 'briefing';
  totalUnread: number;
  actionRequiredCount: number;
  syncStatus: string;
  searchElapsedMs: number | null;
  latestOtp: UnreadOtpSummary | null;
  copilotOpen: boolean;
  onChangeSurface: (next: 'inbox' | 'briefing') => void;
  onCopyOtp: (otp: UnreadOtpSummary) => void;
  onOpenSpotlight: () => void;
  onToggleCopilot: () => void;
  onOpenConnect: () => void;
  onOpenCompose: () => void;
}

export function DesktopTopbar({
  surface,
  totalUnread,
  actionRequiredCount,
  syncStatus,
  searchElapsedMs,
  latestOtp,
  copilotOpen,
  onChangeSurface,
  onCopyOtp,
  onOpenSpotlight,
  onToggleCopilot,
  onOpenConnect,
  onOpenCompose,
}: DesktopTopbarProps) {
  return (
    <header className="desktop-topbar">
      <div className="desktop-brand">
        <span className="brand-title">Zmail Desktop</span>
        <div className="surface-switcher" role="tablist" aria-label="Primary view">
          <button
            type="button"
            role="tab"
            aria-selected={surface === 'inbox'}
            className={surface === 'inbox' ? 'surface-tab active' : 'surface-tab'}
            onClick={() => onChangeSurface('inbox')}
          >
            {'\u6536\u4ef6\u7bb1 ('}{totalUnread})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={surface === 'briefing'}
            className={surface === 'briefing' ? 'surface-tab active' : 'surface-tab'}
            onClick={() => onChangeSurface('briefing')}
          >
            {'\u4eca\u65e5\u53c2\u8c0b\u6c47\u62a5 ('}{actionRequiredCount})
          </button>
        </div>
        <span className="status-pill">{syncStatus}</span>
        {searchElapsedMs !== null && <span className="status-pill">FTS {searchElapsedMs.toFixed(1)} ms</span>}
      </div>

      <div className="desktop-actions">
        {latestOtp && (
          <button type="button" className="otp-pill-btn" onClick={() => onCopyOtp(latestOtp)}>
            {'🔑 \u590d\u5236\u6700\u65b0\u9a8c\u8bc1\u7801 ·'} {latestOtp.code}
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={onOpenSpotlight}>
          ⌘ Spotlight (⌥Space)
        </button>
        <button
          type="button"
          className={copilotOpen ? 'btn-primary' : 'btn-secondary'}
          onClick={onToggleCopilot}
        >
          {'✨ AI \u53c2\u8c0b (⌘J)'}
        </button>
        <button type="button" className="btn-secondary" onClick={onOpenConnect}>
          + Connect
        </button>
        <button type="button" className="btn-primary" onClick={onOpenCompose}>
          Compose
        </button>
      </div>
    </header>
  );
}
