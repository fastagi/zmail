'use client';

import { useEffect, useEffectEvent } from 'react';
import { Search } from 'lucide-react';

import { cn } from '@/utils';

/** A console page reachable from the ⌘K palette and, when it has a `key`, from `G` then that key. */
export interface ConsoleJumpTarget {
  href: string;
  label: string;
  /** Upper-case letter pressed after `G`. */
  key?: string;
}

/** Key caps are symbols, not copy: the same in every locale. */
export const SEARCH_KEYCAP = '⌘K';
export const GO_KEYCAP = 'G';

/** How long `G` waits for its letter. */
const SEQUENCE_MS = 1200;

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest('input, textarea, select') !== null)
  );
}

function modalOpen(): boolean {
  return document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"]') !== null;
}

/**
 * The console's own keyboard: ⌘K (Ctrl+K) opens the jump palette and `G` then a letter goes to a
 * page. Off where a page owns the keyboard (the inbox binds ⌘K and single letters itself).
 */
export function useConsoleShortcuts({
  enabled,
  targets,
  onOpenSearch,
  onGo,
}: {
  enabled: boolean;
  targets: readonly ConsoleJumpTarget[];
  onOpenSearch: () => void;
  onGo: (href: string) => void;
}) {
  const handle = useEffectEvent((event: KeyboardEvent, state: { pendingUntil: number }) => {
    if (event.defaultPrevented || event.isComposing) return;
    const lower = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && lower === 'k') {
      event.preventDefault();
      onOpenSearch();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    if (isTyping(event.target) || modalOpen()) return;
    const now = Date.now();
    if (state.pendingUntil > now) {
      state.pendingUntil = 0;
      const target = targets.find(item => item.key?.toLowerCase() === lower);
      if (target) {
        event.preventDefault();
        onGo(target.href);
      }
      return;
    }
    if (lower === 'g' && !event.shiftKey) state.pendingUntil = now + SEQUENCE_MS;
  });

  useEffect(() => {
    if (!enabled) return;
    const state = { pendingUntil: 0 };
    const listener = (event: KeyboardEvent) => handle(event, state);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [enabled]);
}

/** The header's search pill: a quiet filled field that opens the jump palette. */
export function ConsoleSearchTrigger({
  label,
  onOpen,
  className,
}: {
  label: string;
  onOpen: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+K Control+K"
      className={cn(
        'focus-ring interactive-no-scale flex h-[30px] w-[220px] items-center gap-2 rounded-[9px] bg-[#EAEAEC] pr-1.5 pl-2.5 text-[13px] text-text-muted hover:bg-[#E3E3E6] dark:bg-white/[0.06] dark:hover:bg-white/[0.09]',
        className
      )}
    >
      <Search className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span className="flex-1 truncate text-left">{label}</span>
      <span aria-hidden="true" className="text-[11.5px] text-text-faint">
        {SEARCH_KEYCAP}
      </span>
    </button>
  );
}
