'use client';

import type { ReactNode, RefObject } from 'react';
import { ChevronUp, Maximize2, Minimize2, Minus, X } from 'lucide-react';
import { createPortal } from 'react-dom';

import { useT } from '@/i18n';
import { cn } from '@/utils';

export type ComposeWindowMode = 'docked' | 'minimized' | 'expanded';

interface ComposeWindowShellProps {
  dialogRef: RefObject<HTMLDivElement | null>;
  windowMode: ComposeWindowMode;
  onWindowModeChange: (mode: ComposeWindowMode) => void;
  titleId: string;
  descriptionId: string;
  accessibleTitle: string;
  displayTitle: string;
  closeDisabled: boolean;
  onDismiss: () => void;
  children: ReactNode;
}

/**
 * Gmail-style bottom-right docked composer window with Minimize, Expand-to-Modal, and Close
 * controls; on a phone the open window fills the screen. Keeps `children` mounted across every window mode so draft text, recipient
 * chips, and attached files are preserved without remounting.
 */
export function ComposeWindowShell({
  dialogRef,
  windowMode,
  onWindowModeChange,
  titleId,
  descriptionId,
  accessibleTitle,
  displayTitle,
  closeDisabled,
  onDismiss,
  children,
}: ComposeWindowShellProps) {
  const t = useT('mailbox');
  const isMinimized = windowMode === 'minimized';
  const isExpanded = windowMode === 'expanded';
  const headerButtonClass =
    'inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-text-muted hover:bg-tray hover:text-text-main focus-ring disabled:cursor-not-allowed disabled:opacity-50 max-sm:size-10';

  // In the body: the page's panels clip and offset a fixed window drawn inside them, which cut off
  // the bottom bar on small screens.
  return createPortal(
    <>
      {isExpanded ? (
        <div
          aria-hidden="true"
          data-compose-backdrop="true"
          className="fixed inset-0 z-40 bg-[var(--scrim)]"
          onClick={() => onWindowModeChange('docked')}
        />
      ) : null}
      <div
        ref={dialogRef}
        role="dialog"
        aria-label={accessibleTitle}
        aria-describedby={descriptionId}
        data-state={isMinimized ? 'minimized' : 'open'}
        data-compose-mode={windowMode}
        className={cn(
          'fixed z-50 flex flex-col overflow-hidden bg-bg-surface shadow-dialog',
          windowMode === 'docked' &&
            'right-5 bottom-0 h-[min(38rem,calc(100dvh-4rem))] w-[560px] max-w-[calc(100vw-2rem)] rounded-t-xl max-sm:inset-0 max-sm:h-dvh max-sm:w-full max-sm:max-w-none max-sm:rounded-none',
          windowMode === 'minimized' &&
            'right-5 bottom-0 h-11 w-72 max-w-[calc(100vw-2rem)] rounded-t-xl',
          windowMode === 'expanded' &&
            'top-1/2 left-1/2 h-[80vh] max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 rounded-xl'
        )}
      >
        <header
          data-compose-header="true"
          onClick={isMinimized ? () => onWindowModeChange('docked') : undefined}
          className={cn(
            'flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border-main pr-2 pl-4 text-text-main',
            isMinimized && 'cursor-pointer border-b-0 hover:bg-row-hover'
          )}
        >
          <h2 id={titleId} aria-label={accessibleTitle} className="truncate text-sm font-medium">
            {displayTitle}
          </h2>
          <div className="flex shrink-0 items-center gap-0.5">
            {isMinimized ? (
              <button
                type="button"
                aria-label={t('compose.restore')}
                onClick={event => {
                  event.stopPropagation();
                  onWindowModeChange('docked');
                }}
                className={headerButtonClass}
              >
                <ChevronUp className="size-4" aria-hidden="true" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  aria-label={t('compose.minimize')}
                  onClick={() => onWindowModeChange('minimized')}
                  className={headerButtonClass}
                >
                  <Minus className="size-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={isExpanded ? t('compose.dock') : t('compose.expand')}
                  onClick={() => onWindowModeChange(isExpanded ? 'docked' : 'expanded')}
                  // A phone already shows the open window full screen.
                  className={cn(headerButtonClass, !isExpanded && 'max-sm:hidden')}
                >
                  {isExpanded ? (
                    <Minimize2 className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="size-3.5" aria-hidden="true" />
                  )}
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={t('actions.close')}
              disabled={closeDisabled}
              onClick={event => {
                event.stopPropagation();
                onDismiss();
              }}
              className={headerButtonClass}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </header>
        {children}
      </div>
    </>,
    document.body
  );
}
