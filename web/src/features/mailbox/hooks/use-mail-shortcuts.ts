'use client';

import { useEffect, useEffectEvent, useRef } from 'react';

/** The actions of the unified inbox keyboard (§11.7). */
export type MailShortcut =
  | 'next'
  | 'previous'
  | 'open'
  | 'archive'
  | 'trash'
  | 'star'
  | 'markUnread'
  | 'select'
  | 'reply'
  | 'replyAll'
  | 'forward'
  | 'triage'
  | 'compose'
  | 'search'
  | 'help'
  | 'palette'
  | 'copilot'
  | 'goInbox'
  | 'goSnoozed'
  | 'goSent'
  | 'goArchive'
  | 'goDrafts'
  | 'escape';

/** Keys pressed without a modifier (Shift aside, which `#` and `?` need). */
const singleKeys: Readonly<Record<string, MailShortcut>> = {
  // The arrow keys are not bound here: on a focused row the list moves between rows itself, and
  // anywhere else they stay the browser's, so a long message in the reading pane scrolls.
  j: 'next',
  k: 'previous',
  Enter: 'open',
  e: 'archive',
  '#': 'trash',
  s: 'star',
  // Shift+U, as in Gmail.
  U: 'markUnread',
  x: 'select',
  r: 'reply',
  a: 'replyAll',
  f: 'forward',
  // Shift+F: `f` is Forward, so the AI triage menu takes the capital.
  F: 'triage',
  c: 'compose',
  '/': 'search',
  '?': 'help',
};

/** The key after `g` that names where to go, with Gmail's letters. */
const goKeys: Readonly<Record<string, MailShortcut>> = {
  i: 'goInbox',
  b: 'goSnoozed',
  t: 'goSent',
  a: 'goArchive',
  d: 'goDrafts',
};
/** How long `g` waits for the key after it. */
const GO_WAIT_MS = 1500;

/** Moving may repeat while the key is held; an action runs once per press. */
const repeatable = new Set<MailShortcut>(['next', 'previous']);

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest('input, textarea, select') !== null)
  );
}

/** The docked compose window is a non-modal dialog: it waits for keys only while it has focus. */
const NON_MODAL = '[data-compose-mode="docked"]';

function modalOpen(): boolean {
  return (
    document.querySelector(
      `[role="dialog"][data-state="open"]:not(${NON_MODAL}), [role="alertdialog"]`
    ) !== null
  );
}

/** A key pressed inside the docked compose window belongs to it, not to the inbox behind. */
function inNonModal(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(NON_MODAL) !== null;
}

function shortcutOf(event: KeyboardEvent, going: boolean): MailShortcut | 'go' | null {
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
    const lower = event.key.toLowerCase();
    if (lower === 'k') return 'palette';
    if (lower === 'j') return 'copilot';
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (inNonModal(event.target)) return null;
  if (event.key === 'Escape') return 'escape';
  if (event.isComposing || isTyping(event.target) || modalOpen()) return null;
  // Enter on a control belongs to that control.
  if (event.key === 'Enter' && event.target !== document.body) return null;
  if (going && goKeys[event.key]) return goKeys[event.key];
  if (event.key === 'g') return 'go';
  return singleKeys[event.key] ?? null;
}

/**
 * Binds the unified inbox keys on the page (D29): `j` `k` `Enter` `e` `#`
 * `s` `U` `x` `r` `a` `f` `c` `/` `?`, `g` followed by `i` `b` `t` `a` `d`, `⌘K`/`Ctrl+K`, and `Esc`. Single keys wait while focus is in a
 * field, during IME composition, and while a dialog is open; `⌘K` and `Esc` work anywhere, except
 * that an open dialog keeps `Esc` for itself. Other modifier combinations stay the browser's, and
 * a key some control already handled is left alone. Only bound keys are taken from the browser.
 */
export function useMailShortcuts(
  bindings: Partial<Record<MailShortcut, () => void>>,
  { enabled }: { enabled: boolean }
) {
  // When `g` was pressed last; the next key is read as a place only shortly after it.
  const goAt = useRef<number | null>(null);
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    // Shift on its own is part of typing the next key, not a key after `g`.
    if (event.key === 'Shift') return;
    const going = goAt.current !== null && event.timeStamp - goAt.current <= GO_WAIT_MS;
    goAt.current = null;
    const shortcut = shortcutOf(event, going);
    if (shortcut === 'go') {
      goAt.current = event.timeStamp;
      return;
    }
    if (shortcut === null || (shortcut === 'escape' && modalOpen())) return;
    const action = bindings[shortcut];
    if (!action) return;
    event.preventDefault();
    if (event.repeat && !repeatable.has(shortcut)) return;
    action();
  });

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
