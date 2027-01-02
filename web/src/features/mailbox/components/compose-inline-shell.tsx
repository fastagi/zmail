'use client';

import { X } from 'lucide-react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';

/** The composer as a part of the page, in place of a floating window. */
export function ComposeInlineShell({
  title,
  closeDisabled,
  onDismiss,
  children,
}: {
  title: string;
  closeDisabled: boolean;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const t = useT('mailbox');
  return (
    <section
      aria-label={title}
      className="mx-auto flex h-full min-h-[min(36rem,calc(100dvh-8rem))] w-full max-w-3xl flex-col bg-bg-surface"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border-main py-2 pr-2 pl-4">
        <h1 className="truncate text-xl font-medium tracking-[-0.03em]">{title}</h1>
        <Button
          type="button"
          size="sm"
          isIcon
          variant="ghost"
          className="max-sm:size-10"
          disabled={closeDisabled}
          aria-label={t('actions.close')}
          icon={<X className="size-4" aria-hidden="true" />}
          onClick={onDismiss}
        />
      </header>
      {children}
    </section>
  );
}
