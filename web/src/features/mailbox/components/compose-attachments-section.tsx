'use client';

import {
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type Dispatch,
  type DragEvent,
  type SetStateAction,
} from 'react';
import { Paperclip, Upload, X } from 'lucide-react';
import { useLocale } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { type ComposeDraft } from '@/features/mailbox/components/compose-drafts';
import { ComposeIconButton } from '@/features/mailbox/components/compose-icon-button';
import { fileToBase64, formatBytes } from '@/features/mailbox/components/mail-attachments';
import { MAIL_ATTACHMENTS_MAX_BYTES, MAIL_MAX_ATTACHMENTS } from '@/features/mailbox/schemas';
import { mailboxService } from '@/features/mailbox/services/mailbox-service';
import type { MailAttachment, SendMailMessageInput } from '@/features/mailbox/types';
import { useT } from '@/i18n';

const IMAGE_EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
};

const PASTED_IMAGE_NAME_PATTERN = /^pasted-image-(\d+)\./iu;

function extensionForImageMime(mimeType: string): string {
  const normalized = mimeType.toLowerCase().split(';')[0]?.trim() ?? '';
  return IMAGE_EXTENSION_BY_MIME[normalized] ?? 'png';
}

function nextPastedImageIndex(existingFiles: readonly File[]): number {
  let maxIndex = 0;
  for (const file of existingFiles) {
    const match = PASTED_IMAGE_NAME_PATTERN.exec(file.name);
    if (match) {
      maxIndex = Math.max(maxIndex, Number(match[1]));
    }
  }
  return maxIndex + 1;
}

/** Extracts pasted image files from clipboard data; ignores plain-text clipboard pastes. */
export function extractPastedImageFiles(
  clipboardData: Pick<DataTransfer, 'files' | 'items'> | null | undefined
): File[] {
  if (!clipboardData) return [];
  const fromFiles = Array.from(clipboardData.files ?? []).filter(file =>
    file.type.toLowerCase().startsWith('image/')
  );
  if (fromFiles.length > 0) return fromFiles;

  const fromItems: File[] = [];
  for (const item of Array.from(clipboardData.items ?? [])) {
    if (item.kind === 'file' && item.type.toLowerCase().startsWith('image/')) {
      const file = item.getAsFile();
      if (file) fromItems.push(file);
    }
  }
  return fromItems;
}

/** Assigns a clean `pasted-image-N.<ext>` filename when a pasted image has no usable name. */
export function preparePastedImageFiles(
  images: readonly File[],
  existingFiles: readonly File[]
): File[] {
  let index = nextPastedImageIndex(existingFiles);
  return images.map(file => {
    const trimmed = file.name.trim();
    if (trimmed !== '' && trimmed.toLowerCase() !== 'blob') return file;
    const ext = extensionForImageMime(file.type);
    const filename = `pasted-image-${index}.${ext}`;
    index += 1;
    return new File([file], filename, {
      type: file.type || 'image/png',
      lastModified: file.lastModified || Date.now(),
    });
  });
}

/** True when a drag event carries files rather than plain text or UI elements. */
export function hasDraggedFiles(
  dataTransfer: Pick<DataTransfer, 'types' | 'files' | 'items'> | null | undefined
): boolean {
  if (!dataTransfer) return false;
  if (Array.from(dataTransfer.types ?? []).includes('Files')) return true;
  if ((dataTransfer.files?.length ?? 0) > 0) return true;
  return Array.from(dataTransfer.items ?? []).some(item => item.kind === 'file');
}

export type AttachmentValidationFailure = 'too_many' | 'too_large' | 'empty';

export function validateComposeAttachments(
  existingFiles: readonly File[],
  carried: readonly MailAttachment[],
  incoming: readonly File[]
): { ok: true } | { ok: false; reason: AttachmentValidationFailure } {
  if (incoming.some(file => file.size === 0)) {
    return { ok: false, reason: 'empty' };
  }
  if (existingFiles.length + carried.length + incoming.length > MAIL_MAX_ATTACHMENTS) {
    return { ok: false, reason: 'too_many' };
  }
  const totalBytes =
    existingFiles.reduce((sum, file) => sum + file.size, 0) +
    carried.reduce((sum, file) => sum + file.size, 0) +
    incoming.reduce((sum, file) => sum + file.size, 0);
  if (totalBytes > MAIL_ATTACHMENTS_MAX_BYTES) {
    return { ok: false, reason: 'too_large' };
  }
  return { ok: true };
}

function formatAttachedToast(files: readonly File[], source: 'paste' | 'drop', isZh: boolean) {
  if (files.length === 1) {
    return isZh
      ? `\u5df2\u6dfb\u52a0\u9644\u4ef6\uff1a${files[0].name}`
      : `Attached ${files[0].name}`;
  }
  if (source === 'paste') {
    return isZh
      ? `\u5df2\u7c98\u8d34 ${files.length} \u5f20\u56fe\u7247`
      : `Attached ${files.length} pasted images`;
  }
  return isZh
    ? `\u5df2\u6dfb\u52a0 ${files.length} \u4e2a\u9644\u4ef6`
    : `Attached ${files.length} files`;
}

/**
 * Owns compose attachment limit checks, file-picker additions, clipboard image paste, and
 * drag-and-drop file attachment state for the composer form.
 */
export function useComposeAttachmentsInput({
  files,
  carried,
  disabled,
  setFiles,
  setLostFiles,
  onClearError,
  onInvalidAttachments,
}: {
  files: readonly File[];
  carried: readonly MailAttachment[];
  disabled: boolean;
  setFiles: Dispatch<SetStateAction<File[]>>;
  setLostFiles: Dispatch<SetStateAction<string[]>>;
  onClearError: () => void;
  onInvalidAttachments: () => void;
}) {
  const t = useT('mailbox');
  const locale = useLocale();
  const isZh = locale.toLowerCase().startsWith('zh');
  const [isDragOver, setIsDragOver] = useState(false);

  const filesTooMany = files.length + carried.length > MAIL_MAX_ATTACHMENTS;
  const filesTooLarge =
    files.reduce((total, file) => total + file.size, 0) +
      carried.reduce((total, file) => total + file.size, 0) >
    MAIL_ATTACHMENTS_MAX_BYTES;

  const appendValidatedFiles = (incoming: readonly File[], source: 'paste' | 'drop') => {
    if (disabled || incoming.length === 0) return;
    const prepared = source === 'paste' ? preparePastedImageFiles(incoming, files) : [...incoming];
    const check = validateComposeAttachments(files, carried, prepared);
    if (!check.ok) {
      onInvalidAttachments();
      toast.error(t('errors.attachmentsInvalid'));
      return;
    }
    onClearError();
    setFiles(current => [...current, ...prepared]);
    setLostFiles([]);
    toast.success(formatAttachedToast(prepared, source, isZh));
  };

  const addFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.target.files ?? []);
    // Clear the input so the same file can be chosen again after it is removed.
    event.target.value = '';
    onClearError();
    setFiles(current => [...current, ...chosen]);
    // Attaching anything settles the reminder; removing files later does not bring it back.
    setLostFiles([]);
  };

  const handlePaste = (event: ClipboardEvent<HTMLFormElement>) => {
    if (disabled) return;
    const images = extractPastedImageFiles(event.clipboardData);
    if (images.length === 0) return;
    event.preventDefault();
    appendValidatedFiles(images, 'paste');
  };

  const handleDragOver = (event: DragEvent<HTMLFormElement>) => {
    if (disabled || !hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLFormElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLFormElement>) => {
    setIsDragOver(false);
    if (disabled || !hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    const dropped = Array.from(event.dataTransfer?.files ?? []);
    if (dropped.length > 0) appendValidatedFiles(dropped, 'drop');
  };

  return {
    filesTooMany,
    filesTooLarge,
    isDragOver,
    addFiles,
    formAttachmentProps: {
      onPaste: handlePaste,
      onDragOver: handleDragOver,
      onDragLeave: handleDragLeave,
      onDrop: handleDrop,
    },
  };
}

/** Subtle dashed brand drop overlay rendered over the compose form while dragging files. */
export function ComposeDropOverlay() {
  const t = useT('mailbox');
  const locale = useLocale();
  const isZh = locale.toLowerCase().startsWith('zh');

  return (
    <div
      data-compose-drop-overlay="true"
      aria-live="polite"
      className="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-text-main bg-bg-surface/95 p-6 text-center"
    >
      <Upload className="mb-1 size-5 text-text-muted" aria-hidden="true" />
      <p className="text-sm font-medium text-text-main">
        {isZh ? '\u677e\u5f00\u4ee5\u6dfb\u52a0\u9644\u4ef6' : 'Drop files to attach'}
      </p>
      <p className="text-xs text-text-muted">{t('compose.attachHint')}</p>
    </div>
  );
}

/** Below this many encoded bytes a send finishes too quickly for progress to help. */
const UPLOAD_PROGRESS_MIN_BYTES = 1_024 * 1_024;

/** True when the files of a send are large enough to report upload progress for. */
export function sendNeedsUploadProgress(
  attachments: readonly { content: string }[] | undefined
): boolean {
  const encoded = (attachments ?? []).reduce((total, file) => total + file.content.length, 0);
  return encoded >= UPLOAD_PROGRESS_MIN_BYTES;
}

/**
 * Shows the upload of a large send as one toast that counts up. `report` takes the uploaded
 * fraction (0 to 1); `done` removes the toast once the send has settled.
 */
export function createUploadProgressToast(label: (percent: number) => string): {
  report: (fraction: number) => void;
  done: () => void;
} {
  let toastId: string | number | undefined;
  let shown = -1;
  return {
    report: fraction => {
      const percent = Math.max(0, Math.min(100, Math.floor(fraction * 100)));
      if (percent === shown) return;
      shown = percent;
      toastId = toast.loading(label(percent), toastId === undefined ? undefined : { id: toastId });
    },
    done: () => {
      if (toastId !== undefined) toast.dismiss(toastId);
    },
  };
}

/** The bar's Attach button with its hidden file field; the limits are in its description. */
export function ComposeAttachButton({
  disabled,
  onAddFiles,
}: {
  disabled: boolean;
  onAddFiles: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const t = useT('mailbox');
  const fileInput = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        ref={fileInput}
        id="mail-compose-files"
        type="file"
        multiple
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onAddFiles}
      />
      <ComposeIconButton
        label={t('compose.attach')}
        hint={t('compose.attachHint')}
        icon={<Paperclip className="size-4" aria-hidden="true" />}
        disabled={disabled}
        aria-describedby="mail-compose-attach-hint"
        onClick={() => fileInput.current?.click()}
      />
      <span id="mail-compose-attach-hint" className="sr-only">
        {t('compose.attachHint')}
      </span>
    </>
  );
}

function AttachmentRow({
  name,
  size,
  disabled,
  onRemove,
}: {
  name: string;
  size: number;
  disabled: boolean;
  onRemove: () => void;
}) {
  const t = useT('mailbox');
  return (
    <li className="flex min-h-9 items-center gap-2 border-b border-dashed border-border-main pr-2 pl-4">
      <Paperclip className="size-3.5 shrink-0 text-text-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-[13px] text-text-main" title={name}>
        {name}
      </span>
      <span className="label-mono whitespace-nowrap text-text-muted">{formatBytes(size)}</span>
      <Button
        type="button"
        size="xs"
        isIcon
        variant="ghost"
        className="max-sm:size-10"
        disabled={disabled}
        icon={<X className="size-3.5" aria-hidden="true" />}
        aria-label={t('compose.removeAttachment', { name })}
        onClick={onRemove}
      />
    </li>
  );
}

/** Runs a send and, when its files are large, shows their upload until the send has settled. */
export async function withUploadProgress<Result>(
  input: SendMailMessageInput,
  label: (percent: number) => string,
  send: (
    input: SendMailMessageInput & { onUploadProgress?: (fraction: number) => void }
  ) => Promise<Result>
): Promise<Result> {
  const progress = sendNeedsUploadProgress(input.attachments)
    ? createUploadProgressToast(label)
    : null;
  try {
    return await send({ ...input, onUploadProgress: progress?.report });
  } finally {
    progress?.done();
  }
}

/** Encodes forwarded and newly chosen attachments into base64 send payloads. */
export async function encodeComposeAttachments({
  organizationId,
  forwarded,
  carried,
  files,
}: {
  organizationId: number;
  forwarded: ComposeDraft['forwarded'];
  carried: readonly MailAttachment[];
  files: readonly File[];
}) {
  const forwardedPayloads = forwarded
    ? await Promise.all(
        carried.map(async attachment => ({
          filename: attachment.filename,
          ...(attachment.content_type ? { content_type: attachment.content_type } : {}),
          content: await fileToBase64(
            await mailboxService.fetchAttachment(
              organizationId,
              forwarded.mailboxId,
              forwarded.messageId,
              attachment
            )
          ),
        }))
      )
    : [];
  const chosenPayloads = await Promise.all(
    files.map(async file => ({
      filename: file.name,
      ...(file.type ? { content_type: file.type } : {}),
      content: await fileToBase64(file),
    }))
  );
  return [...forwardedPayloads, ...chosenPayloads];
}

/** The attached files as slim rows; nothing while there are none. */
export function ComposeAttachmentsSection({
  files,
  carried,
  lostFiles,
  restoringFiles,
  overLimit,
  disabled,
  onRemoveCarried,
  onRemoveFile,
}: {
  files: readonly File[];
  carried: readonly MailAttachment[];
  lostFiles: readonly string[];
  restoringFiles: boolean;
  /** Too many files or too large together: the limit is shown. */
  overLimit: boolean;
  disabled: boolean;
  onRemoveCarried: (attachmentId: number) => void;
  onRemoveFile: (index: number) => void;
}) {
  const t = useT('mailbox');

  return (
    <>
      {lostFiles.length > 0 && files.length === 0 && !restoringFiles ? (
        <p
          role="status"
          className="shrink-0 border-b border-border-main px-4 py-2 text-xs text-warning"
        >
          {t('compose.draftFilesLost', { names: lostFiles.join(', ') })}
        </p>
      ) : null}
      {files.length + carried.length > 0 ? (
        <ul className="max-h-32 shrink-0 overflow-y-auto overscroll-contain">
          {carried.map(attachment => (
            <AttachmentRow
              key={`forwarded-${String(attachment.id)}`}
              name={attachment.filename}
              size={attachment.size}
              disabled={disabled}
              onRemove={() => onRemoveCarried(attachment.id)}
            />
          ))}
          {files.map((file, index) => (
            // A list the user edits by position; two files may share a name.
            <AttachmentRow
              key={index}
              name={file.name}
              size={file.size}
              disabled={disabled}
              onRemove={() => onRemoveFile(index)}
            />
          ))}
        </ul>
      ) : null}
      {overLimit ? (
        <p className="shrink-0 border-b border-border-main px-4 py-2 text-xs text-error">
          {t('compose.attachHint')}
        </p>
      ) : null}
    </>
  );
}
