import type { ReactNode } from 'react';
import Link from 'next/link';

import { Logo } from '@/components/ui/icons';
import { cn } from '@/utils';

/** The centered column of an entry page; goes on the page's `<main>` inside {@link EntryFrame}. */
export const entryMainClassName =
  'm-auto flex w-full max-w-[400px] flex-col gap-[18px] px-5 pt-8 pb-16 sm:px-0';

/** Underlined text link of the entry pages. */
export const entryLinkClassName =
  'focus-ring rounded-sm font-medium text-text-subtle underline decoration-border underline-offset-[3px] hover:text-text-main';

/** The page outside the console: the brand on top, one column of content in the middle. */
export function EntryFrame({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-tray text-text-main">
      <header className="flex items-center justify-between gap-4 px-5 pt-5 sm:px-9 sm:pt-7">
        <Link href="/" className="focus-ring flex items-center gap-2.5 rounded-md">
          <Logo className="size-[30px] text-primary" aria-hidden="true" />
          <span className="text-base font-semibold tracking-[-0.02em]">Zmail</span>
        </Link>
        {actions ? <div className="flex items-center gap-1.5">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

/** What an entry page is for: its title and one sentence. */
export function EntryHeading({
  title,
  description,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.03em] text-balance">
        {title}
      </h1>
      {description ? (
        <p className="mt-2 text-[14.5px] leading-[22px] text-text-muted">{description}</p>
      ) : null}
    </div>
  );
}
