'use client';

import type { RefObject } from 'react';

import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useT } from '@/i18n';

import { ConsoleSidebar, type ConsoleSidebarProps } from './console-sidebar';

/**
 * The console's menu for viewports below the sidebar breakpoint.
 * Loaded lazily the first time the header menu button is pressed.
 */
export function ConsoleMobileNav({
  open,
  onOpenChange,
  triggerRef,
  ...sidebar
}: Omit<ConsoleSidebarProps, 'onNavigate'> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The header menu button; it lives outside the lazy sheet, so focus is returned by hand. */
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const t = useT('console');
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        id="console-mobile-nav"
        aria-describedby={undefined}
        className="w-72 gap-0 border-border-main bg-bg-canvas p-0"
        onCloseAutoFocus={event => {
          event.preventDefault();
          triggerRef.current?.focus();
        }}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{t('navigation')}</SheetTitle>
        </SheetHeader>
        {/* The menu's first row leaves room for the sheet's close button. */}
        <div className="min-h-0 flex-1 [&_[data-sidebar-head]]:pr-12">
          <ConsoleSidebar {...sidebar} onNavigate={() => onOpenChange(false)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
