import type { BriefSummaryTrayPayload } from '../shared/ipc-channels.ts';

export const SPOTLIGHT_SHORTCUTS = ['CommandOrControl+Shift+M', 'Alt+Space'] as const;

export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean;
  unregisterAll(): void;
}

export interface ExecutiveTrayActions {
  onOpenBriefing: () => void;
  onOpenCopilot: () => void;
  onToggleSpotlight: () => void;
  onQuickCompose: () => void;
  onSyncNow: () => void;
  onOpenWindow: () => void;
}

export interface TrayMenuItemSpec {
  label?: string;
  enabled?: boolean;
  type?: 'separator';
  role?: 'quit';
  click?: () => void;
}

/**
 * Registers global Spotlight shortcuts (`CommandOrControl+Shift+M` and `Alt+Space`),
 * gracefully tolerating OS conflicts when another app already owns an accelerator.
 */
export function registerSpotlightShortcuts(
  globalShortcut: GlobalShortcutLike,
  onTrigger: () => void
): string[] {
  const registered: string[] = [];
  for (const accelerator of SPOTLIGHT_SHORTCUTS) {
    try {
      if (globalShortcut.register(accelerator, onTrigger)) {
        registered.push(accelerator);
      }
    } catch {
      // Gracefully ignore registration failure if shortcut is unavailable on host OS
    }
  }
  return registered;
}

export function formatExecutiveTrayStatus(
  unreadCount: number,
  brief: BriefSummaryTrayPayload | null
): string {
  if (brief?.summary?.trim()) {
    return brief.summary.trim();
  }
  return unreadCount > 0 ? `🟡 0 Action Required · ${unreadCount} Unread` : '🟢 All Clear · 0 Unread';
}

export function buildExecutiveTrayMenuTemplate(
  unreadCount: number,
  brief: BriefSummaryTrayPayload | null,
  actions: ExecutiveTrayActions
): TrayMenuItemSpec[] {
  const statusLine = formatExecutiveTrayStatus(unreadCount, brief);
  return [
    { label: `Zmail — ${statusLine}`, enabled: false },
    { type: 'separator' },
    { label: 'Open Morning Briefing', click: actions.onOpenBriefing },
    { label: 'Ask AI Copilot (⌘J)', click: actions.onOpenCopilot },
    { label: 'Spotlight Command Bar (⌥Space)', click: actions.onToggleSpotlight },
    { type: 'separator' },
    { label: 'Quick Compose', click: actions.onQuickCompose },
    { label: 'Sync Now', click: actions.onSyncNow },
    { label: 'Open Zmail', click: actions.onOpenWindow },
    { type: 'separator' },
    { label: 'Quit Zmail', role: 'quit' },
  ];
}
