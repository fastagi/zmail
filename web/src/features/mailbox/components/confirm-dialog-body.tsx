'use client';

import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useDialogReturnFocus } from '@/features/mailbox/hooks/use-dialog-return-focus';

export type ConfirmDialogProps = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  /** `destructive` unless confirming loses nothing. */
  confirmVariant?: 'destructive' | 'default';
  cancelLabel: string;
  pending: boolean;
  icon?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
};

/** The dialog itself, loaded by ConfirmDialog the first time it opens. */
export default function ConfirmDialogBody({
  open,
  title,
  description,
  confirmLabel,
  confirmVariant = 'destructive',
  cancelLabel,
  pending,
  icon,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const returnFocus = useDialogReturnFocus(open);
  return (
    <Dialog open={open} onOpenChange={next => !next && !pending && onCancel()}>
      <DialogContent size="sm" role="alertdialog" onCloseAutoFocus={returnFocus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={confirmVariant}
            loading={pending}
            icon={icon}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
