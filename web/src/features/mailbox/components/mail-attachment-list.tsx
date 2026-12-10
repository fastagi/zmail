'use client';

import { Download, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { formatBytes } from '@/features/mailbox/components/mail-attachments';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { mailboxService } from '@/features/mailbox/services/mailbox-service';
import type { MailAttachment, MailMessage } from '@/features/mailbox/types';
import { useT } from '@/i18n';

/**
 * The file's kind as a short tag and a hue, so a PDF or a sheet is told apart at a glance. A hue
 * and one inline style instead of a class per kind keeps the reader's bundle small.
 */
const KIND_HUES: [RegExp, number][] = [
  [/^pdf$/u, 25],
  [/^(docx?|rtf|odt|pages|txt|md)$/u, 255],
  [/^(xlsx?|csv|ods|numbers)$/u, 150],
  [/^(pptx?|key|odp)$/u, 50],
  [/^(png|jpe?g|gif|webp|heic|svg)$/u, 300],
  [/^(zip|rar|7z|gz|tar)$/u, 85],
];

function fileKind(filename: string): { tag: string; hue: number | undefined } {
  const ext = filename.includes('.') ? (filename.split('.').pop() ?? '').toLowerCase() : '';
  const hue = KIND_HUES.find(([pattern]) => pattern.test(ext))?.[1];
  return { tag: (ext || 'file').slice(0, 4).toUpperCase(), hue };
}

/** A message's files as chips; loaded lazily, only for mail that has files. */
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
    <section aria-label={t('message.attachments')} className="space-y-2">
      <div className="flex items-baseline gap-2 text-xs text-text-muted">
        <h3 className="text-sm font-medium text-text-main">{t('message.attachments')}</h3>
        {/* With several files, how many and how big together; one file says it on its chip. */}
        {message.attachments.length > 1 ? (
          <span className="tabular-nums">
            {message.attachments.length} · {formatBytes(total)}
          </span>
        ) : null}
      </div>
      {/* Each file is one chip: its kind, its name and size; clicking it downloads it. */}
      <ul className="flex flex-wrap gap-2">
        {message.attachments.map(attachment => {
          const kind = fileKind(attachment.filename);
          const busy = pending === attachment.id;
          return (
            <li key={attachment.id} className="max-w-full min-w-0 sm:max-w-[16rem]">
              <button
                type="button"
                disabled={pending !== null}
                aria-label={t('message.download', { name: attachment.filename })}
                title={attachment.filename}
                className="group flex w-full items-center gap-2.5 rounded-lg border border-border-subtle bg-bg-surface py-2 pr-2.5 pl-2 text-left transition-colors hover:border-border hover:bg-row-hover focus-ring disabled:opacity-70"
                onClick={() => void download(attachment)}
              >
                <span
                  aria-hidden="true"
                  className="flex h-8 w-9 shrink-0 items-center justify-center rounded-md bg-[color-mix(in_oklab,currentColor_12%,transparent)] text-[10px] font-semibold tracking-wide text-text-muted"
                  style={
                    kind.hue === undefined ? undefined : { color: `oklch(0.58 0.16 ${kind.hue})` }
                  }
                >
                  {kind.tag}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-text-main">
                    {attachment.filename}
                  </span>
                  <span className="block text-xs text-text-muted tabular-nums">
                    {formatBytes(attachment.size)}
                  </span>
                </span>
                {busy ? (
                  <Loader2
                    className="size-4 shrink-0 animate-spin text-text-muted"
                    aria-hidden="true"
                  />
                ) : (
                  <Download
                    className="size-4 shrink-0 text-text-faint transition-colors group-hover:text-text-main"
                    aria-hidden="true"
                  />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
