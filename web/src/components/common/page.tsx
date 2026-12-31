import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import { cn } from '@/utils';

/** The frame of a console page: the same margins, and the same 24px between its parts. */
export function PageBody({
  narrow = false,
  className,
  children,
}: {
  /** Settings and forms, which read better in a column than across a wide screen. */
  narrow?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex w-full flex-col gap-6 px-4 py-6 sm:px-8 lg:px-11 lg:pt-9 lg:pb-8',
        narrow && 'max-w-[856px]',
        className
      )}
    >
      {children}
    </div>
  );
}

/** A console page's title, what it is for, and its actions. */
export function PageHeader({
  title,
  description,
  back,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** The page this one belongs under. */
  back?: { href: string; label: string };
  /** The page's actions, the primary one last. */
  children?: ReactNode;
}) {
  return (
    <div className="space-y-4">
      {back ? (
        <Link
          href={back.href}
          className="inline-flex items-center gap-2 text-[13px] text-text-muted focus-ring hover:text-text-main"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          {back.label}
        </Link>
      ) : null}
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b border-border-main pb-5">
        <div className="min-w-0 flex-[1_1_280px]">
          <h1 className="text-[26px] leading-[32px] font-medium tracking-[-0.03em] sm:text-[30px] sm:leading-[36px] text-text-main">
            {title}
          </h1>
          {description ? (
            <p className="mt-1.5 max-w-[640px] text-sm leading-[21px] text-text-muted">
              {description}
            </p>
          ) : null}
        </div>
        {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
      </header>
    </div>
  );
}

/** A part of a page under its own heading. */
export function PageSection({
  title,
  description,
  actions,
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={cn('space-y-4', className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-[17px] leading-6 font-medium tracking-[-0.02em] text-text-main">{title}</h2>
          {description ? (
            <p className="mt-1 max-w-[640px] text-[13px] leading-[19px] text-text-muted">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** One setting: its name and meaning on the left, its control on the right, a line below. */
export function SettingRow({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-dashed border-border-main py-4 has-[[role=switch]]:flex-row has-[[role=switch]]:items-center has-[[role=switch]]:justify-between sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 max-w-[600px]">
        <div className="text-sm font-medium text-text-main">{title}</div>
        {description ? (
          <div className="mt-[3px] text-[13px] leading-[19px] text-text-muted">{description}</div>
        ) : null}
      </div>
      {children ? <div className="shrink-0">{children}</div> : null}
    </div>
  );
}

/** A quiet aside on the page, set off by a rule at its side. */
export function PageNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'border-l-2 border-border-strong py-0.5 pl-3.5 text-[13px] leading-[19px] text-text-muted',
        className
      )}
    >
      {children}
    </div>
  );
}
