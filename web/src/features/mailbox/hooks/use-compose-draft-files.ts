import { useEffect, useState } from 'react';

import { loadComposeDraftFiles } from '@/features/mailbox/components/compose-draft-store';

/**
 * The files of an open composer. After a reload they come back from where this browser kept them;
 * until that read ends (`restoringFiles`) they are neither reported lost nor forgotten.
 */
export function useComposeDraftFiles(
  draftKey: string,
  readKept: () => readonly File[],
  keptNames: readonly string[] | undefined
) {
  const [keptFiles] = useState<readonly File[]>(readKept);
  const [files, setFiles] = useState<File[]>(() => [...keptFiles]);
  // Files named by a draft kept before a reload, which this page no longer holds.
  const [lostFiles, setLostFiles] = useState<string[]>(() =>
    keptFiles.length > 0 ? [] : [...(keptNames ?? [])]
  );
  const [restoringFiles, setRestoringFiles] = useState(() => lostFiles.length > 0);
  useEffect(() => {
    if (!restoringFiles) return;
    let live = true;
    void loadComposeDraftFiles(draftKey).then(found => {
      if (!live) return;
      setRestoringFiles(false);
      if (found.length === 0) return;
      // Files attached meanwhile already settled the draft.
      setFiles(current => (current.length > 0 ? current : found));
      setLostFiles([]);
    });
    return () => {
      live = false;
    };
  }, [draftKey, restoringFiles]);
  return { files, setFiles, lostFiles, setLostFiles, restoringFiles };
}
