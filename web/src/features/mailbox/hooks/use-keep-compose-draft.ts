import { useEffect, type RefObject } from 'react';

import {
  draftToKeep,
  readComposeDraft,
  writeComposeDraft,
  writeComposeDraftFiles,
} from '@/features/mailbox/components/compose-draft-store';
import type { ComposeDraft } from '@/features/mailbox/components/compose-drafts';

/**
 * Keeps what is written in this browser as it changes, so leaving the page any way keeps the draft
 * as closing the composer does. Nothing is written once the message was sent or discarded.
 */
export function useKeepComposeDraft({
  draftKey,
  startingDraft,
  to,
  cc,
  bcc,
  subject,
  body,
  files,
  lostFiles,
  savedId,
  restoringFiles,
  sentRef,
}: {
  draftKey: string;
  startingDraft: ComposeDraft;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  files: File[];
  lostFiles: string[];
  savedId: number | undefined;
  restoringFiles: boolean;
  sentRef: RefObject<boolean>;
}) {
  useEffect(() => {
    if (sentRef.current) return;
    const attachments = files.length > 0 ? files.map(file => file.name) : lostFiles;
    const keep = draftToKeep(
      {
        to,
        cc,
        ...(bcc === '' ? {} : { bcc }),
        subject,
        body,
        ...(attachments.length > 0 ? { attachments } : {}),
      },
      startingDraft
    );
    const pending = readComposeDraft(draftKey)?.pending;
    writeComposeDraft(
      draftKey,
      keep && {
        ...keep,
        ...(savedId !== undefined && { savedId }),
        ...(pending && { pending }),
      }
    );
    // Files still being read back are not forgotten in the meantime.
    if (!restoringFiles || files.length > 0) writeComposeDraftFiles(draftKey, files);
  }, [
    draftKey,
    startingDraft,
    to,
    cc,
    bcc,
    subject,
    body,
    files,
    lostFiles,
    savedId,
    restoringFiles,
    sentRef,
  ]);
}
