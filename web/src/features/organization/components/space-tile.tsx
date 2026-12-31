import { cn } from '@/utils';

/** A team is a square tile, a person a round one, so the two read apart at a glance. */
export function SpaceTile({
  name,
  personal = false,
  className,
}: {
  name: string;
  /** Accepted for callers that still pass it; tiles no longer carry a tint of their own. */
  id?: number;
  personal?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-8 shrink-0 items-center justify-center font-mono text-[11.5px] font-medium',
        personal
          ? 'rounded-full bg-avatar-bg text-text-subtle'
          : 'rounded-sm border border-border-strong bg-bg-surface text-text-main',
        className
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

/** Up to two initials of a name or address. */
export function initialsOf(name: string): string {
  return name
    .split(/[\s@._-]+/u)
    .filter(Boolean)
    .map(part => Array.from(part)[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}
