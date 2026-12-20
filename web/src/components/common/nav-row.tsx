import type { ComponentProps, ReactNode } from 'react';
import Link from 'next/link';

import { cn } from '@/utils';

/** One row of the console's sidebar: an icon, a name, and an optional count. */
export function NavRow({
  active,
  icon,
  count,
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof Link>, 'children'> & {
  active: boolean;
  icon: ReactNode;
  count?: number;
  children: ReactNode;
}) {
  return (
    <Link
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-8 items-center gap-2.5 rounded-[10px] px-2.5 text-[13.5px] transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus-ring active:scale-[0.98] motion-reduce:transition-none',
        active
          ? 'bg-nav-selected font-medium text-text-main shadow-pill'
          : 'text-text-muted hover:bg-nav-hover hover:text-text-main',
        className
      )}
      {...props}
    >
      <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {count ? (
        <span aria-hidden="true" className="text-xs font-normal text-text-muted tabular-nums">
          {count}
        </span>
      ) : null}
    </Link>
  );
}

/** A titled run of rows. */
export function NavGroup({
  title,
  hint,
  children,
}: {
  title?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div role={title ? 'group' : undefined} aria-label={title}>
      {title ? (
        <p className="flex justify-between px-2.5 pb-[5px] text-xs text-text-muted">
          <span className="font-medium">{title}</span>
          {hint ? <span>{hint}</span> : null}
        </p>
      ) : null}
      <div className="flex flex-col gap-px">{children}</div>
    </div>
  );
}
