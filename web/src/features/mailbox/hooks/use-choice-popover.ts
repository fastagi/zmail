import { useRef, useState } from 'react';

/**
 * A popover of choices. A choice closes it with the focus already back on its button, so a dialog
 * the choice opens finds the button as the place to return to, and keeps the focus it takes.
 */
export function useChoicePopover() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const chosen = useRef(false);
  return {
    open,
    onOpenChange: (next: boolean) => {
      if (next) chosen.current = false;
      setOpen(next);
    },
    triggerRef,
    choose: () => {
      chosen.current = true;
      triggerRef.current?.focus();
      setOpen(false);
    },
    onCloseAutoFocus: (event: Event) => {
      if (chosen.current) event.preventDefault();
    },
  };
}
