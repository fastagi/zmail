'use client';

import { Download, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { formatBytes } from '@/features/mailbox/components/mail-attachments';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { mailboxService } from '@/features/mailbox/services/mailbox-service';
import type { MailAttachment, MailMessage } from '@/features/mailbox/types';
import { useT } from '@/i18n';

/** The file's kind as a short tag, so a PDF or a sheet is told apart at a glance. */
function fileKind(filename: string): string {
  const ext = filename.includes('.') ? (filename.split('.').pop() ?? '') : '';
  return (ext || 'file').slice(0, 4).toUpperCase();
}

/** A message's files as ruled rows; loaded lazily, only for mail that has files. */
export default function MailAttachmentList({ message }: { message: MailMessage }) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const [pending, setPending] = useState<number | null>(null);
  if (message.attachments.length === 0) return null;

  const download = async (attachment: MailAttachment) => {
    setPending(attachment.id);
    try {
      await mailboxService.downloadAttachment(
        organizationId,
        message.mailbox_id,
        message.id,
        attachment
      );
    } catch {
      toast.error(t('message.downloadFailed'));
    } finally {
      setPending(null);
    }
  };

  const total = message.attachments.reduce((sum, attachment) => sum + attachment.size, 0);
  return (
    <section aria-label={t('message.attachments')}>
      <div className="label-mono flex items-baseline gap-2 text-text-muted">
        <h3>{t('message.attachments')}</h3>
        {/* With several files, how many and how big together; one file says it on its row. */}
        {message.attachments.length > 1 ? (
          <span>
            {message.attachments.length} · {formatBytes(total)}
          </span>
        ) : null}
      </div>
      {/* Each file is one row: its kind, its name and size; clicking it downloads it. */}
      <ul className="mt-1">
        {message.attachments.map(attachment => (
          <li key={attachment.id}>
            <button
              type="button"
              disabled={pending !== null}
              aria-label={t('message.download', { name: attachment.filename })}
              title={attachment.filename}
              className="group flex h-9 w-full items-center gap-3 text-left text-[13px] focus-ring hover:bg-row-hover disabled:opacity-70"
              onClick={() => void download(attachment)}
            >
              <span
                aria-hidden="true"
                className="label-mono w-11 shrink-0 border border-border-main text-center text-text-muted"
              >
                {fileKind(attachment.filename)}
              </span>
              <span className="min-w-0 truncate font-medium text-text-main">
                {attachment.filename}
              </span>
              <span className="label-mono shrink-0 text-text-muted">
                {formatBytes(attachment.size)}
              </span>
              {pending === attachment.id ? (
                <Loader2
                  className="mr-1 ml-auto size-4 shrink-0 animate-spin text-text-muted"
                  aria-hidden="true"
                />
              ) : (
                <Download
                  className="mr-1 ml-auto size-4 shrink-0 text-text-muted group-hover:text-text-main"
                  aria-hidden="true"
                />
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
