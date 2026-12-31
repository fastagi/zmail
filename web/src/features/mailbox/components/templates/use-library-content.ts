'use client';

import { useCallback, useEffect, useState } from 'react';

import { loadLibraryContent } from '@/features/mailbox/utils/template-gallery/catalog';
import type { LibraryContent } from '@/features/mailbox/utils/template-gallery/types';

/** The library's wording, a chunk of its own that loads when the library first opens. */
export function useLibraryContent() {
  const [content, setContent] = useState<LibraryContent | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    loadLibraryContent().then(
      loaded => {
        if (current) setContent(loaded);
      },
      () => {
        if (current) setFailed(true);
      }
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setFailed(false);
    setAttempt(value => value + 1);
  }, []);

  return { content, failed, retry };
}
