'use client';

import type { RefObject } from 'react';
import { Plus } from 'lucide-react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ConnectedMailboxesList } from '@/features/mailbox/components/connected-mailboxes-list';
import type { ExternalConnectPreset } from '@/features/mailbox/components/external-connect-flow';
import type {
  ExternalMailConnection,
  ExternalMailConnector,
} from '@/features/mailbox/external-mail-schemas';
import { useDialogReturnFocus } from '@/features/mailbox/hooks/use-dialog-return-focus';
import { useT } from '@/i18n';

/** The inbox's dialog around the member's connected mailboxes, with a way to add another. */
export function ConnectedMailboxesDialog({
  open,
  onOpenChange,
  organizationId,
  connections,
  connectors,
  error,
  onAdd,
  onReconnectWithPassword = null,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: number;
  connections: readonly ExternalMailConnection[] | undefined;
  /**
   * The instance's connectors, to tell an app password connection from an OAuth one and to know
   * which still run; undefined while the list is unknown.
   */
  connectors?: readonly ExternalMailConnector[];
  error: boolean;
  /** Opens the connect dialog; null when the instance offers no connector. */
  onAdd: (() => void) | null;
  /** Opens the connect form for an app password connection; null hides its Reconnect. */
  onReconnectWithPassword?: ((preset: ExternalConnectPreset) => void) | null;
  /** Shared with the connect dialog, so focus goes back to where the flow began. */
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const t = useT('mailbox');
  const returnFocus = useDialogReturnFocus(open, returnFocusRef);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[32rem]"
        onCloseAutoFocus={returnFocus}
        data-return-focus-chain=""
      >
        <DialogHeader>
          <DialogTitle>{t('external.manage.title')}</DialogTitle>
          <DialogDescription>{t('external.manage.description')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{t('external.manage.loadFailed')}</AlertDescription>
            </Alert>
          ) : connections && connections.length === 0 ? (
            <p className="text-sm text-text-muted">{t('external.manage.empty')}</p>
          ) : (
            <ConnectedMailboxesList
              organizationId={organizationId}
              connections={connections ?? []}
              connectors={connectors}
              onReconnectWithPassword={onReconnectWithPassword}
            />
          )}
          {onAdd ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<Plus className="size-4" />}
              onClick={onAdd}
            >
              {t('external.manage.add')}
            </Button>
          ) : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export default ConnectedMailboxesDialog;
