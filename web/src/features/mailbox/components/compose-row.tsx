'use client';

import type { ReactNode } from 'react';

import { Label } from '@/components/ui/label';
import { cn } from '@/utils';

/**
 * The line under a composer field: it turns ink while the field is being written in, and red while
 * it is refused.
 */
export const composeRuleClassName =
  'border-b border-border-main transition-colors duration-150 has-[:is(input,textarea):focus]:border-text-main has-[[aria-invalid=true]]:border-destructive!';

/** One field of the composer: its name on the left, the borderless control, a line below. */
export function ComposeRow({
  label,
  htmlFor,
  labelClassName,
  trailing,
  children,
}: {
  label: string;
  /** The control's id; without one the row only shows a value. */
  htmlFor?: string;
  labelClassName?: string;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const nameClassName = cn(
    'w-14 shrink-0 py-2.5 text-[13px] leading-5 font-normal text-text-muted',
    labelClassName
  );
  return (
    <div className={cn('flex shrink-0 items-start gap-2 px-4', composeRuleClassName)}>
      {htmlFor ? (
        <Label htmlFor={htmlFor} className={nameClassName}>
          {label}
        </Label>
      ) : (
        <span className={nameClassName}>{label}</span>
      )}
      <div className="min-w-0 flex-1">{children}</div>
      {trailing ? <div className="flex h-10 shrink-0 items-center gap-0.5">{trailing}</div> : null}
    </div>
  );
}
