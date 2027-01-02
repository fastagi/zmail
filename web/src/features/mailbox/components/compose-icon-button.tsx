'use client';

import type { ComponentProps, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/utils';

/**
 * A quiet icon button of the composer's bottom bar, with its name in a tooltip. It passes every
 * other prop to the button, so a menu trigger can wrap it with `asChild`.
 */
export function ComposeIconButton({
  label,
  hint,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'children' | 'isIcon' | 'aria-label' | 'title'> & {
  label: string;
  icon: ReactNode;
  /** The tooltip, when it says more than the name (a shortcut, a limit). */
  hint?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          {...props}
          isIcon
          aria-label={label}
          className={cn(
            'text-text-muted aria-expanded:bg-tray aria-expanded:text-text-main max-sm:size-10',
            className
          )}
        />
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {hint ?? label}
      </TooltipContent>
    </Tooltip>
  );
}
