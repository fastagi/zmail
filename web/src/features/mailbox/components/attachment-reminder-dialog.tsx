'use client';

import { ConfirmDialog } from '@/features/mailbox/components/confirm-dialog';
import { useT } from '@/i18n';

/** Asks before sending a message that speaks of an attachment and has none. */
export function AttachmentReminder({
  open,
  onSend,
  onBack,
}: {
  open: boolean;
  onSend: () => void;
  onBack: () => void;
}) {
  const t = useT('mailbox');
  return (
    <ConfirmDialog
      open={open}
      title={t('compose.attachmentReminder.title')}
      description={t('compose.attachmentReminder.description')}
      confirmLabel={t('compose.attachmentReminder.send')}
      confirmVariant="default"
      cancelLabel={t('compose.attachmentReminder.back')}
      pending={false}
      onConfirm={onSend}
      onCancel={onBack}
    />
  );
}
