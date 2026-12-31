'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * The refresh button spins only for a refresh the member asked for: the list also refetches in
 * the background every few seconds, and a spinner on each poll reads as constant loading. The
 * spin lasts until the fetch it started ends, or briefly when nothing needed fetching.
 */
export function useAskedRefresh(refreshing: boolean, onRefresh: () => void) {
  const [asked, setAsked] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (!asked) return undefined;
    if (refreshing) {
      started.current = true;
      return undefined;
    }
    const done = window.setTimeout(
      () => {
        started.current = false;
        setAsked(false);
      },
      started.current ? 0 : 600
    );
    return () => window.clearTimeout(done);
  }, [asked, refreshing]);
  return {
    spinning: asked,
    refresh: () => {
      started.current = false;
      setAsked(true);
      onRefresh();
    },
  };
}
