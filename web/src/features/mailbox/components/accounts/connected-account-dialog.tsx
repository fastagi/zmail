'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { reconnectHref } from '@/features/mailbox/components/accounts/reconnect-href';
import { ConnectedMailboxesList } from '@/features/mailbox/components/connected-mailboxes-list';
import type {
  ExternalMailConnection,
  ExternalMailConnector,
} from '@/features/mailbox/external-mail-schemas';
import { useDialogReturnFocus } from '@/features/mailbox/hooks/use-dialog-return-focus';
import { connectedMailboxHref } from '@/features/mailbox/utils/external-mail';
import { useT } from '@/i18n';

/** One connected account: its last sync, reconnecting, disconnecting, and its settings. */
export function ConnectedAccountDialog({
  organizationId,
  connection,
  hasMailbox,
  connectors,
  onClose,
  onSettings,
}: {
  organizationId: number;
  /** The account to manage; null closes the dialog. */
  connection: ExternalMailConnection | null;
  /** The caller still has the account's mailbox, so it can be opened and set up. */
  hasMailbox: boolean;
  connectors: readonly ExternalMailConnector[] | undefined;
  onClose: () => void;
  onSettings: (mailboxId: number) => void;
}) {
  const t = useT('mailbox');
  const router = useRouter();
  const returnFocus = useDialogReturnFocus(connection !== null);
  return (
    <Dialog open={connection !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-[32rem]" onCloseAutoFocus={returnFocus}>
        {connection ? (
          <>
            <DialogHeader>
              <DialogTitle className="break-all">{connection.account_address}</DialogTitle>
              <DialogDescription>{t('accounts.dialog.description')}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <ConnectedMailboxesList
                key={connection.id}
                organizationId={organizationId}
                connections={[connection]}
                connectors={connectors}
                returnTo="accounts"
                onReconnectWithPassword={({ connectionId }) =>
                  router.push(reconnectHref(organizationId, connectionId))
                }
              />
            </DialogBody>
            {hasMailbox ? (
              <DialogFooter>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => onSettings(connection.mailbox_id)}
                >
                  {t('accounts.dialog.settings')}
                </Button>
                <Button asChild variant="outline">
                  <Link href={connectedMailboxHref(organizationId, connection.mailbox_id)}>
                    {t('accounts.dialog.openInbox')}
                  </Link>
                </Button>
              </DialogFooter>
            ) : null}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
