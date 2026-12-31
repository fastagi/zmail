'use client';

import { useEffect, useEffectEvent, useId } from 'react';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';

export interface ShortcutItem {
  /** Stable identifier for the shortcut row. */
  id: string;
  /** Human-readable action description. */
  label: string;
  /** Key cap(s) rendered in order (e.g., `['J']` or `['⌘K']`). */
  keys: readonly string[];
}

export interface ShortcutGroup {
  /** Stable group identifier. */
  id: string;
  /** Group heading shown above the shortcut list. */
  title: string;
  /** Ordered shortcuts belonging to this group. */
  items: readonly ShortcutItem[];
}

/** Default Superhuman-style keyboard shortcut groups for the inbox cheat-sheet. */
export const KEYBOARD_SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    id: 'navigation',
    title: 'Navigation',
    items: [
      { id: 'next', label: 'Next conversation', keys: ['J'] },
      { id: 'previous', label: 'Previous conversation', keys: ['K'] },
      { id: 'open', label: 'Open conversation', keys: ['Enter'] },
      { id: 'escape', label: 'Close / Back', keys: ['Esc'] },
    ],
  },
  {
    id: 'actions',
    title: 'Actions',
    items: [
      { id: 'compose', label: 'Compose', keys: ['C'] },
      { id: 'reply', label: 'Reply', keys: ['R'] },
      { id: 'archive', label: 'Archive', keys: ['E'] },
      { id: 'star', label: 'Star', keys: ['S'] },
      { id: 'delete', label: 'Delete', keys: ['#'] },
    ],
  },
  {
    id: 'search-and-mode',
    title: 'Search & Mode',
    items: [
      { id: 'search', label: 'Search', keys: ['/'] },
      { id: 'command-palette', label: 'Command Palette', keys: ['⌘K'] },
      { id: 'shortcuts', label: 'Shortcuts', keys: ['?'] },
    ],
  },
] as const;

/**
 * Returns `true` when `target` is inside an editable form control or `contentEditable`
 * region where single-key shortcuts like `?` must not steal user input.
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  if (
    target.closest(
      'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'
    ) !== null
  ) {
    return true;
  }
  return false;
}

export interface UseShortcutHelpHotkeyOptions {
  /** Whether the global `?` listener is active. Defaults to `true`. */
  enabled?: boolean;
}

/**
 * Listens for `?` (`Shift+/`) on `window` and invokes `onOpen` when focus is not inside
 * an `<input>`, `<textarea>`, `<select>`, or `contentEditable` element.
 */
export function useShortcutHelpHotkey(
  onOpen: () => void,
  options: UseShortcutHelpHotkeyOptions = {}
) {
  const { enabled = true } = options;

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    const isQuestionMark = event.key === '?' || (event.key === '/' && event.shiftKey);
    if (!isQuestionMark) return;

    if (isEditableEventTarget(event.target) || isEditableEventTarget(document.activeElement)) {
      return;
    }

    event.preventDefault();
    onOpen();
  });

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled]);
}

export interface KeyboardShortcutsDialogProps {
  /** Controls whether the cheat-sheet dialog is open. */
  open: boolean;
  /** Called when the dialog requests an open-state change (Esc, backdrop click, close button). */
  onOpenChange: (open: boolean) => void;
  /** Optional callback to customize focus restoration on close. */
  onCloseAutoFocus?: (event: Event) => void;
  /** Shortcut groups to display. Defaults to `KEYBOARD_SHORTCUT_GROUPS`. */
  groups?: readonly ShortcutGroup[];
  /** Dialog title. Defaults to `"Keyboard shortcuts"`. */
  title?: string;
  /** Dialog subtitle. */
  description?: string;
  /** Accessible label for the close button. Defaults to `"Close"`. */
  closeLabel?: string;
  /** Additional classes applied to the dialog content container. */
  className?: string;
}

/**
 * Crisp, accessible Keyboard Shortcuts Cheat-Sheet dialog organized into logical groups
 * (Navigation, Actions, Search & Mode).
 */
export function KeyboardShortcutsDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
  groups = KEYBOARD_SHORTCUT_GROUPS,
  title = 'Keyboard shortcuts',
  description = 'Navigate and triage your inbox at keyboard speed.',
  closeLabel = 'Close',
  className,
}: KeyboardShortcutsDialogProps) {
  const baseId = useId();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="lg"
        closeLabel={closeLabel}
        onCloseAutoFocus={onCloseAutoFocus}
        className={className}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <DialogBody>
          <div className="gap-x-10 sm:columns-2">
            {groups.map(group => {
              const headingId = `${baseId}-${group.id}`;
              return (
                <section key={group.id} aria-labelledby={headingId} className="break-inside-avoid pb-5">
                  <h3
                    id={headingId}
                    className="label-mono border-b border-border-main pb-1.5 text-text-muted"
                  >
                    {group.title}
                  </h3>
                  <dl className="divide-y divide-dashed divide-border-main text-[13px]">
                    {group.items.map(item => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-4 py-1.5"
                      >
                        <dt className="text-text-main">{item.label}</dt>
                        <dd className="flex shrink-0 items-center gap-1.5">
                          {item.keys.map(key => (
                            <Kbd key={key}>{key}</Kbd>
                          ))}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              );
            })}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
