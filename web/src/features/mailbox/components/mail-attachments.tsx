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

/**
 * The files of a message with a download button each. Files are only ever saved, never opened in
 * the page: the API serves them as opaque downloads.
 */
