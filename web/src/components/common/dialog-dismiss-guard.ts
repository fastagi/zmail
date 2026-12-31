/**
 * Props for a form dialog's `DialogContent` that keep typed input from vanishing by accident:
 * while `dirty`, Escape and a click outside the dialog do nothing, so only the dialog's own
 * Cancel or close button (a deliberate choice) closes it. A clean form closes either way.
 */
export function dialogDismissGuard(dirty: boolean) {
  const hold = (event: Event) => {
    if (dirty) event.preventDefault();
  };
  return { onEscapeKeyDown: hold, onInteractOutside: hold };
}
