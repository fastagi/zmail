import type { ReactNode } from 'react';
import Link from 'next/link';

import { Logo } from '@/components/ui/icons';
import { cn } from '@/utils';

/** The ruled column of an entry page; goes on the page's `<main>` inside {@link EntryFrame}. */
export const entryMainClassName =
  'mx-auto flex w-full max-w-[496px] flex-1 flex-col gap-7 border-border-main bg-bg-canvas px-5 pt-12 pb-16 sm:border-x sm:px-12 sm:pt-20';

/** Underlined text link of the entry pages. */
export const entryLinkClassName =
  'focus-ring rounded-sm text-text-main underline decoration-border-strong underline-offset-4 hover:decoration-current';

/** The page outside the console: a ruled header and one column of content on a dot grid. */
export function EntryFrame({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="bg-bg-canvas text-text-main sm:p-2">
      <div className="flex min-h-svh flex-col border-border-main sm:min-h-[calc(100svh-1rem)] sm:border">
        <header className="flex h-14 items-stretch justify-between border-b border-border-main">
          <Link
            href="/"
            className="focus-ring flex items-center gap-2.5 px-5 focus-visible:-outline-offset-2! sm:px-8"
          >
            <Logo className="size-6 text-text-main" aria-hidden="true" />
            <span className="text-lg font-medium tracking-[-0.03em]">Zmail</span>
          </Link>
          {actions ? (
            <div className="flex items-center gap-1.5 border-l border-border-main px-3">
              {actions}
            </div>
          ) : null}
        </header>
        <div className="dot-grid flex flex-1 flex-col">{children}</div>
      </div>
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
      <h1 className="text-[36px] leading-[1.08] font-medium tracking-[-0.04em] text-balance sm:text-[40px]">
        {title}
      </h1>
      {description ? (
        <p className="mt-3 text-base leading-6 text-pretty text-text-subtle">{description}</p>
      ) : null}
    </div>
  );
}
