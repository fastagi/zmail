import type { ComponentProps, ReactNode } from 'react';
import { Check, ChevronRight, MoreHorizontal } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/utils';

/** The look the management pages share: see docs/VISUAL_STYLE.md. */

export type StatusTone = 'good' | 'waiting' | 'bad' | 'live' | 'quiet';

const toneClassName: Record<StatusTone, string> = {
  good: 'bg-success',
  waiting: 'bg-warning',
  bad: 'bg-error',
  live: 'bg-brand',
  quiet: 'bg-border-strong',
};

/** A state as a small dot and a word. The word carries the meaning; the dot only repeats it. */
export function StatusDot({
  tone,
  pulse = false,
  className,
  children,
  ...props
}: ComponentProps<'span'> & { tone: StatusTone; pulse?: boolean }) {
  return (
    <span
      className={cn('inline-flex items-baseline gap-2 text-[13px] text-text-subtle', className)}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-1.5 shrink-0 -translate-y-px rounded-full',
          toneClassName[tone],
          pulse && 'motion-safe:animate-pulse'
        )}
      />
      {children}
    </span>
  );
}

export interface RulerStep {
  key: string;
  label: string;
}

/** Numbered steps in joined cells: the current one is a solid block, a finished one is ticked. */
export function StepRuler({
  label,
  steps,
  current,
  doneLabel,
  className,
}: {
  label: string;
  steps: readonly RulerStep[];
  /** Index of the current step; past the last one, every step is done. */
  current: number;
  /** Read out after a finished step's name. */
  doneLabel: string;
  className?: string;
}) {
  return (
    <ol
      aria-label={label}
      className={cn(
        'flex w-full divide-x divide-border-main overflow-hidden rounded-md border border-border-main',
        className
      )}
    >
      {steps.map((step, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li
            key={step.key}
            aria-current={active ? 'step' : undefined}
            data-state={done ? 'done' : active ? 'current' : 'upcoming'}
            className={cn(
              'flex min-w-0 items-center gap-2 px-3 py-2 text-[13px]',
              // On a phone only the current step has room for its name.
              active ? 'flex-1 bg-block text-block-ink' : 'text-text-muted sm:flex-1'
            )}
          >
            <span aria-hidden="true" className="label-mono shrink-0">
              {done ? <Check className="size-3.5 text-success" /> : `[0${index + 1}]`}
            </span>
            <span className={cn('truncate', !active && 'max-sm:sr-only')}>{step.label}</span>
            {done ? <span className="sr-only">{doneLabel}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** The menu at the end of a row, for what is done rarely. */
export function RowMenu({
  label,
  loading,
  disabled,
  children,
}: {
  label: string;
  loading?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          isIcon
          noScale
          loading={loading}
          disabled={disabled}
          aria-label={label}
          title={label}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Extra detail folded under one line, ruled like the rows around it. */
export function Disclosure({
  summary,
  className,
  children,
  ...props
}: Omit<ComponentProps<'details'>, 'summary'> & { summary: ReactNode }) {
  return (
    <details className={cn('group/fold border-b border-border-main', className)} {...props}>
      <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-sm font-medium text-text-main focus-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-4 shrink-0 text-text-muted transition-transform group-open/fold:rotate-90"
          aria-hidden="true"
        />
        {summary}
      </summary>
      <div className="pb-5 pl-6">{children}</div>
    </details>
  );
}
