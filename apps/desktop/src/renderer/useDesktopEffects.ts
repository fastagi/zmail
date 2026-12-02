import { useEffect } from 'react';
import type { ZmailDesktopBridge } from '../shared/ipc-channels.ts';
import {
  SEED_MESSAGES,
  subscribeSyncFeedSSE,
  type DesktopAccountConfig,
  type MailBriefingSnapshot,
} from './api.ts';

export interface DesktopEffectsOptions {
  bridge?: ZmailDesktopBridge;
  activeAccount: DesktopAccountConfig | null;
  selectedAccountId: string | null;
  searchText: string;
  totalUnread: number;
  briefing: MailBriefingSnapshot;
  loadLocalMessages: (accountId: string | null, queryText: string) => Promise<void>;
  openNewCompose: () => void;
  onSyncNow: () => void;
  onToggleCopilot: () => void;
  onOpenCopilot: () => void;
  onToggleSpotlight: () => void;
  onOpenBriefing: () => void;
  onStatusChange: (status: string) => void;
}

export function useDesktopEffects({
  bridge,
  activeAccount,
  selectedAccountId,
  searchText,
  totalUnread,
  briefing,
  loadLocalMessages,
  openNewCompose,
  onSyncNow,
  onToggleCopilot,
  onOpenCopilot,
  onToggleSpotlight,
  onOpenBriefing,
  onStatusChange,
}: DesktopEffectsOptions): void {
  useEffect(() => {
    const preventFileDropNavigation = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('dragover', preventFileDropNavigation);
    window.addEventListener('drop', preventFileDropNavigation);
    return () => {
      window.removeEventListener('dragover', preventFileDropNavigation);
      window.removeEventListener('drop', preventFileDropNavigation);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        onToggleCopilot();
      } else if (
        (e.altKey && e.code === 'Space') ||
        ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'm')
      ) {
        e.preventDefault();
        onToggleSpotlight();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onToggleCopilot, onToggleSpotlight]);

  useEffect(() => {
    if (!bridge) return;
    void bridge.upsertMessages(SEED_MESSAGES);
    const unsubs = [
      bridge.onComposeRequested(openNewCompose),
      bridge.onSyncRequested(onSyncNow),
      bridge.onSpotlightToggled(onToggleSpotlight),
      bridge.onBriefingRequested(onOpenBriefing),
      bridge.onCopilotRequested(onOpenCopilot),
      bridge.onOAuthCallback((p) =>
        onStatusChange(p.error ? `OAuth error: ${p.error}` : `OAuth connected for ${p.account ?? 'mailbox'}`)
      ),
    ];
    return () => {
      for (const fn of unsubs) fn();
    };
  }, [bridge, onOpenBriefing, onOpenCopilot, onStatusChange, onSyncNow, onToggleSpotlight, openNewCompose]);

  useEffect(() => {
    void loadLocalMessages(selectedAccountId, searchText);
  }, [loadLocalMessages, searchText, selectedAccountId]);

  useEffect(() => {
    if (!bridge) return;
    void bridge.updateBriefSummary({
      summary: briefing.traySummary,
      actionRequiredCount: briefing.kpis.actionRequiredCount,
      unreadCount: totalUnread,
    });
  }, [bridge, briefing.kpis.actionRequiredCount, briefing.traySummary, totalUnread]);

  useEffect(() => {
    if (!bridge || !activeAccount) return;
    let sub: { close: () => void } | null = null;
    let disposed = false;
    void bridge.getAuthToken(activeAccount.id).then((token) => {
      if (disposed || !token) return;
      sub = subscribeSyncFeedSSE({
        apiBaseUrl: activeAccount.apiBaseUrl,
        bearerToken: token,
        organizationId: activeAccount.organizationId,
        onEvent: () => void loadLocalMessages(selectedAccountId, searchText),
      });
    });
    return () => {
      disposed = true;
      sub?.close();
    };
  }, [activeAccount, bridge, loadLocalMessages, searchText, selectedAccountId]);
}
