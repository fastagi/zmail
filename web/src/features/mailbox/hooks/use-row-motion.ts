import { useEffect, useState } from 'react';

/** How long a newly arrived row keeps its highlight. */
export const ROW_ARRIVAL_MS = 1600;
/** How many rows of a freshly shown list enter one after another. */
export const ROW_STAGGER_LIMIT = 12;

const NONE: ReadonlySet<number> = new Set();

/**
 * Sorts a list's ids against the ids already shown. A list sharing no id with what was shown
 * (the first page, or another folder) is fresh. Otherwise the unseen ids above the first seen one
 * arrived: new mail lands at the top, while older pages load below and are not arrivals.
 */
export function classifyRows(
  known: ReadonlySet<number> | null,
  ids: readonly number[]
): { fresh: boolean; arrived: number[] } {
  const firstKnown = known === null ? -1 : ids.findIndex(id => known.has(id));
  if (firstKnown < 0) return { fresh: true, arrived: [] };
  return { fresh: false, arrived: ids.slice(0, firstKnown) };
}

/**
 * Which rows animate: `entering` rows stagger in when a list is first shown, `arriving` rows
 * (new mail at the top) slide in with a brief highlight. `listKey` names the list, so switching
 * folders starts over instead of treating the other folder's rows as new mail.
 */
export function useRowMotion(
  listKey: string,
  ids: readonly number[]
): { entering: ReadonlySet<number>; arriving: ReadonlySet<number> } {
  const [shown, setShown] = useState<{ key: string; ids: ReadonlySet<number> } | null>(null);
  const [entering, setEntering] = useState(NONE);
  const [arriving, setArriving] = useState(NONE);

  const known = shown?.key === listKey ? shown.ids : null;
  const unseen = ids.some(id => known === null || !known.has(id));
  if (ids.length > 0 && unseen) {
    const { fresh, arrived } = classifyRows(known, ids);
    // Rows seen once stay seen, so a row put back by an undo does not count as new mail.
    setShown({ key: listKey, ids: new Set(fresh ? ids : [...(known ?? []), ...ids]) });
    if (fresh) {
      setEntering(new Set(ids.slice(0, ROW_STAGGER_LIMIT)));
      setArriving(NONE);
    } else if (arrived.length > 0) {
      setArriving(previous => new Set([...previous, ...arrived]));
    }
  }

  useEffect(() => {
    if (arriving.size === 0) return;
    const timer = setTimeout(() => setArriving(NONE), ROW_ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [arriving]);

  return { entering, arriving };
}
