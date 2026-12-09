'use client';

import { lazy, Suspense, useState } from 'react';

import type { ConfirmDialogProps } from '@/features/mailbox/components/confirm-dialog-body';

// The dialog primitive loads the first time a confirmation opens, so pages that show a
// "delete forever" button but are never asked to confirm do not ship it up front.
const ConfirmDialogBody = lazy(() => import('@/features/mailbox/components/confirm-dialog-body'));

/** Confirms an action that cannot be undone; stays open while it runs. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const [opened, setOpened] = useState(props.open);
  // Once mounted it stays mounted, so the dialog can animate closed.
  if (props.open && !opened) setOpened(true);
  if (!opened) return null;
  return (
    <Suspense fallback={null}>
      <ConfirmDialogBody {...props} />
    </Suspense>
  );
}
