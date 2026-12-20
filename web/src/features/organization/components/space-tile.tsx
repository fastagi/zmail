import { cn } from '@/utils';

const tints = [
  'bg-[#E6EEF9] text-[#1F4B99] dark:bg-[#1F4B99]/30 dark:text-[#B9CFF3]',
  'bg-[#E9F3E6] text-[#2F5E22] dark:bg-[#2F5E22]/35 dark:text-[#BFDDB5]',
  'bg-[#F3EAF7] text-[#65357A] dark:bg-[#65357A]/35 dark:text-[#DDC2E8]',
  'bg-[#FBEFE0] text-[#7A4B00] dark:bg-[#7A4B00]/35 dark:text-[#F1D3A4]',
] as const;

/** A team is a tinted square, a person a round one, so the two read apart at a glance. */
export function SpaceTile({
  name,
  id = 0,
  personal = false,
  className,
}: {
  name: string;
  /** Picks the tint, so a team keeps its color everywhere. */
  id?: number;
  personal?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-8 shrink-0 items-center justify-center text-xs font-semibold',
        personal ? cn('rounded-full', tints[3]) : cn('rounded-[9px]', tints[id % 3]),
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
