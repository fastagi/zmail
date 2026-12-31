'use client';

import { Paperclip } from 'lucide-react';

import { useT } from '@/i18n';

/** A short size such as `812 B`, `14.2 KB`, or `3.1 MB`. */
export function formatBytes(size: number): string {
  if (size < 1_024) return `${size} B`;
  if (size < 1_024 * 1_024) return `${(size / 1_024).toFixed(1)} KB`;
  return `${(size / (1_024 * 1_024)).toFixed(1)} MB`;
}

/** Reads a file as standard base64 without building one huge intermediate string. */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

/** Images the page may show: raster formats only, so nothing in the file can run. */
const PREVIEW_IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

/** Larger images are only saved: decoding them in the page would stall it. */
export const PREVIEW_IMAGE_MAX_BYTES = 15 * 1_024 * 1_024;

/**
 * The image type a file is shown as in the page, or null when it is only ever saved. The file
 * name and the declared type must agree on one of the raster formats above; the page then labels
 * the bytes with that type itself and never with the one the sender declared.
 */
export function previewImageType(file: {
  filename: string;
  content_type: string;
  size: number;
}): string | null {
  if (file.size < 1 || file.size > PREVIEW_IMAGE_MAX_BYTES) return null;
  const extension = file.filename.includes('.')
    ? (file.filename.split('.').pop() ?? '').toLowerCase()
    : '';
  const type = PREVIEW_IMAGE_TYPES[extension];
  if (!type) return null;
  const declared = file.content_type.split(';')[0]?.trim().toLowerCase();
  return declared === type || (declared === 'image/jpg' && type === 'image/jpeg') ? type : null;
}

/** A paperclip for list rows; the count is announced to screen readers. */
export function AttachmentIndicator({ count }: { count: number }) {
  const t = useT('mailbox');
  if (count < 1) return null;
  const label = t('list.attachments', { count });
  return (
    <Paperclip
      className="inline size-3.5 shrink-0 text-muted-foreground"
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
    </Paperclip>
  );
}
