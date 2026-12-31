'use client';

import type { RefObject } from 'react';
import { useRouter } from 'next/navigation';

import { Dialog, DialogContent } from '@/components/ui/dialog';
import {
  ExternalConnectFlow,
  type ExternalConnectPreset,
} from '@/features/mailbox/components/external-connect-flow';
import type { ExternalMailConnector } from '@/features/mailbox/external-mail-schemas';
import { useDialogReturnFocus } from '@/features/mailbox/hooks/use-dialog-return-focus';
import { connectedMailboxHref } from '@/features/mailbox/utils/external-mail';

export type { ExternalConnectPreset };

/**
 * The inbox's dialog around the connect steps (`ExternalConnectFlow`). Closing it starts the steps
 * over; a bound account closes it and opens the new mailbox, as the callback page does.
 */
export function ExternalConnectDialog({
  open,
  onOpenChange,
  organizationId,
  connectors,
  preset = null,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: number;
  connectors: readonly ExternalMailConnector[];
  /** Opens on a password connector's form to restore that address; null for a new binding. */
  preset?: ExternalConnectPreset | null;
  /** Shared with the dialogs that open this one, so focus goes back to where the flow began. */
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const returnFocus = useDialogReturnFocus(open, returnFocusRef);
  const router = useRouter();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[28rem]"
        onCloseAutoFocus={returnFocus}
        data-return-focus-chain=""
      >
        <ExternalConnectFlow
          frame="dialog"
          organizationId={organizationId}
          connectors={connectors}
          preset={preset}
          onConnected={({ connection }) => {
            onOpenChange(false);
            router.push(connectedMailboxHref(organizationId, connection.mailbox_id));
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

export default ExternalConnectDialog;
