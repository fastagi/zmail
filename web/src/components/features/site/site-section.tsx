import type { ReactNode } from 'react';

import { cn } from '@/utils';

/** Side padding every section of the public pages shares, so text lines up under the logo. */
export const siteGutter = 'px-5 sm:px-8 lg:px-12';

/** The accent band: solid brand colour in light mode, its deep tint in dark mode. */
export const accentBand = 'bg-brand text-text-on-brand dark:bg-brand-subtle dark:text-text-main';

export const sectionTitleClassName =
  'text-[28px] leading-[1.12] font-medium tracking-[-0.035em] text-balance sm:text-[40px]';

/** The opening of a page: a large headline, one supporting line, and what to do next. */
export function PageIntro({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className={cn(siteGutter, 'pt-14 pb-12 sm:pt-20 lg:pt-24 lg:pb-16')}>
      <h1 className="max-w-[1080px] text-[42px] leading-[1.04] font-medium tracking-[-0.045em] text-balance break-words sm:text-6xl lg:text-[80px]">
        {title}
      </h1>
      <div className="mt-7 flex flex-col gap-6 sm:mt-9 lg:flex-row lg:items-center">
        <p className="max-w-[620px] text-lg leading-7 text-pretty text-text-subtle sm:text-xl sm:leading-8">
          {description}
        </p>
        {children ? (
          <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-3 lg:border-l lg:border-border-main lg:pl-6">
            {children}
          </div>
        ) : null}
      </div>
    </header>
  );
}

/** A section's heading, with its one sentence across from it. */
export function SectionIntro({
  id,
  title,
  description,
}: {
  id?: string;
  title: string;
  description?: string;
}) {
  return (
    <div
      className={cn(
        siteGutter,
        'grid gap-x-24 gap-y-4 border-b border-border-main py-10 lg:py-14',
        description && 'lg:grid-cols-2 lg:items-end'
      )}
    >
      <h2 id={id} className={sectionTitleClassName}>
        {title}
      </h2>
      {description ? (
        <p className="max-w-[520px] text-base leading-7 text-pretty text-text-subtle">{description}</p>
      ) : null}
    </div>
  );
}
