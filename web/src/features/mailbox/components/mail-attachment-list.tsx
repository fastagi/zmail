'use client';

import { ChevronLeft, ChevronRight, Download, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatBytes, previewImageType } from '@/features/mailbox/components/mail-attachments';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { mailboxService } from '@/features/mailbox/services/mailbox-service';
import type { MailAttachment, MailMessage } from '@/features/mailbox/types';
import { useT } from '@/i18n';

/** The file's kind as a short tag, so a PDF or a sheet is told apart at a glance. */
function fileKind(filename: string): string {
  const ext = filename.includes('.') ? (filename.split('.').pop() ?? '') : '';
  return (ext || 'file').slice(0, 4).toUpperCase();
}

/** `all` while every file is being saved, a file's id while that one is. */
type Pending = number | 'all' | null;

/**
 * A message's files as ruled rows; loaded lazily, only for mail that has files. A raster image
 * opens in the page; every other file is only ever saved.
 */
export default function MailAttachmentList({ message }: { message: MailMessage }) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const [pending, setPending] = useState<Pending>(null);
  const [previewId, setPreviewId] = useState<number | null>(null);
  if (message.attachments.length === 0) return null;

  const save = (attachment: MailAttachment) =>
    mailboxService.downloadAttachment(organizationId, message.mailbox_id, message.id, attachment);

  const download = async (attachment: MailAttachment) => {
    setPending(attachment.id);
    try {
      await save(attachment);
    } catch {
      toast.error(t('message.downloadFailed'));
    } finally {
      setPending(null);
    }
  };

  // One after another: a browser asks once before it saves several files from one page.
  const downloadAll = async () => {
    setPending('all');
    try {
      for (const attachment of message.attachments) await save(attachment);
    } catch {
      toast.error(t('message.downloadFailed'));
    } finally {
      setPending(null);
    }
  };

  const images = message.attachments.filter(attachment => previewImageType(attachment) !== null);
  const total = message.attachments.reduce((sum, attachment) => sum + attachment.size, 0);
  const several = message.attachments.length > 1;
  return (
    <section aria-label={t('message.attachments')}>
      <div className="label-mono flex h-7 items-center gap-2 text-text-muted">
        <h3>{t('message.attachments')}</h3>
        {/* With several files, how many and how big together; one file says it on its row. */}
        {several ? (
          <span>
            {message.attachments.length} · {formatBytes(total)}
          </span>
        ) : null}
        {several ? (
          <Button
            variant="ghost"
            size="xs"
            className="ml-auto"
            loading={pending === 'all'}
            disabled={pending !== null}
            icon={<Download className="size-3.5" aria-hidden="true" />}
            onClick={() => void downloadAll()}
          >
            {t('message.downloadAll')}
          </Button>
        ) : null}
      </div>
      {/* Each file is one row: its kind, its name and size. An image opens; the rest download. */}
      <ul className="mt-1">
        {message.attachments.map(attachment => {
          const isImage = previewImageType(attachment) !== null;
          const busy = pending === attachment.id || pending === 'all';
          return (
            <li key={attachment.id} className="tint flex items-center hover:bg-row-hover">
              <button
                type="button"
                disabled={!isImage && pending !== null}
                aria-label={t(isImage ? 'message.preview' : 'message.download', {
                  name: attachment.filename,
                })}
                title={attachment.filename}
                className="group flex h-9 min-w-0 flex-1 items-center gap-3 text-left text-[13px] focus-ring disabled:opacity-70"
                onClick={() => (isImage ? setPreviewId(attachment.id) : void download(attachment))}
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
                {isImage ? null : (
                  <span className="mr-1 ml-auto flex size-7 shrink-0 items-center justify-center">
                    {busy ? (
                      <Loader2 className="size-4 animate-spin text-text-muted" aria-hidden="true" />
                    ) : (
                      <Download
                        className="size-4 text-text-muted group-hover:text-text-main"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                )}
              </button>
              {/* An image row opens the picture, so saving it gets a control of its own. */}
              {isImage ? (
                <button
                  type="button"
                  disabled={pending !== null}
                  aria-label={t('message.download', { name: attachment.filename })}
                  className="mr-1 flex size-7 shrink-0 items-center justify-center text-text-muted focus-ring hover:text-text-main disabled:opacity-70"
                  onClick={() => void download(attachment)}
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="size-4" aria-hidden="true" />
                  )}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <ImagePreview
        message={message}
        images={images}
        openId={previewId}
        onOpenChange={setPreviewId}
        onDownload={attachment => void download(attachment)}
        downloading={pending !== null}
      />
    </section>
  );
}

type Loaded = { id: number; url: string } | { id: number; failed: true };

/** One image of a message in a dialog, with the others one arrow key away. */
function ImagePreview({
  message,
  images,
  openId,
  onOpenChange,
  onDownload,
  downloading,
}: {
  message: MailMessage;
  images: readonly MailAttachment[];
  openId: number | null;
  onOpenChange: (id: number | null) => void;
  onDownload: (attachment: MailAttachment) => void;
  downloading: boolean;
}) {
  const t = useT('mailbox');
  const organizationId = useMailOrganizationId();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const index = images.findIndex(image => image.id === openId);
  const current = index >= 0 ? images[index] : undefined;

  useEffect(() => {
    if (!current) return;
    const type = previewImageType(current);
    if (!type) return;
    let cancelled = false;
    let url: string | null = null;
    mailboxService
      .fetchAttachment(organizationId, message.mailbox_id, message.id, current)
      .then(bytes => {
        if (cancelled) return;
        // The page names the type itself; the sender's own label is never trusted.
        url = URL.createObjectURL(new Blob([bytes], { type }));
        setLoaded({ id: current.id, url });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ id: current.id, failed: true });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [current, organizationId, message.mailbox_id, message.id]);

  if (!current) return null;
  const shown = loaded?.id === current.id ? loaded : null;
  const step = (offset: number) => {
    const next = images[(index + offset + images.length) % images.length];
    if (next) onOpenChange(next.id);
  };

  return (
    <Dialog open onOpenChange={open => (open ? undefined : onOpenChange(null))}>
      <DialogContent
        size="xl"
        aria-describedby={undefined}
        onKeyDown={event => {
          if (images.length < 2) return;
          if (event.key === 'ArrowLeft') step(-1);
          if (event.key === 'ArrowRight') step(1);
        }}
      >
        <DialogHeader>
          <DialogTitle className="truncate text-[15px]">{current.filename}</DialogTitle>
        </DialogHeader>
        <div
          className={`flex min-h-[40dvh] flex-1 items-center justify-center overflow-hidden bg-bg-canvas ${shown ? '' : 'progress-line'}`}
          aria-busy={!shown}
        >
          {shown === null ? (
            <span className="sr-only" role="status">
              {t('message.previewLoading')}
            </span>
          ) : 'failed' in shown ? (
            <p role="alert" className="px-6 text-center text-[13px] text-text-muted">
              {t('message.previewFailed')}
            </p>
          ) : (
            // A blob URL of bytes the page fetched itself; next/image cannot optimise it.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={shown.url}
              src={shown.url}
              alt={current.filename}
              className="enter-fade max-h-[68dvh] max-w-full object-contain"
            />
          )}
        </div>
        <DialogFooter className="items-center sm:justify-between">
          <span className="label-mono tnum text-text-muted">
            {formatBytes(current.size)}
            {images.length > 1
              ? ` · ${t('message.previewPosition', { current: index + 1, total: images.length })}`
              : ''}
          </span>
          <span className="flex items-center gap-1">
            {images.length > 1 ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  isIcon
                  aria-label={t('message.previewPrevious')}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  isIcon
                  aria-label={t('message.previewNext')}
                  onClick={() => step(1)}
                >
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Button>
              </>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              disabled={downloading}
              icon={<Download className="size-4" aria-hidden="true" />}
              onClick={() => onDownload(current)}
            >
              {t('message.downloadFile')}
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
