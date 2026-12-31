import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ROW_ARRIVAL_MS,
  ROW_STAGGER_LIMIT,
  classifyRows,
  useRowMotion,
} from '@/features/mailbox/hooks/use-row-motion';

describe('classifyRows', () => {
  it('treats a list with no shown id as fresh', () => {
    expect(classifyRows(null, [3, 2, 1])).toEqual({ fresh: true, arrived: [] });
    expect(classifyRows(new Set([9]), [3, 2])).toEqual({ fresh: true, arrived: [] });
  });

  it('counts only unseen rows above the first seen one as arrivals', () => {
    expect(classifyRows(new Set([2, 1]), [5, 4, 2, 1, 0])).toEqual({
      fresh: false,
      arrived: [5, 4],
    });
  });
});

describe('useRowMotion', () => {
  afterEach(() => vi.useRealTimers());

  it('staggers a fresh list, then marks new mail at the top as arriving for a while', () => {
    vi.useFakeTimers();
    const ids = Array.from({ length: 20 }, (_, index) => 100 - index);
    const { result, rerender } = renderHook(
      ({ key, list }: { key: string; list: number[] }) => useRowMotion(key, list),
      { initialProps: { key: 'inbox', list: ids } }
    );
    expect(result.current.entering.size).toBe(ROW_STAGGER_LIMIT);
    expect(result.current.arriving.size).toBe(0);

    // An older page loads below: no arrival.
    rerender({ key: 'inbox', list: [...ids, 1, 0] });
    expect(result.current.arriving.size).toBe(0);

    // New mail lands on top.
    rerender({ key: 'inbox', list: [101, ...ids, 1, 0] });
    expect([...result.current.arriving]).toEqual([101]);

    act(() => vi.advanceTimersByTime(ROW_ARRIVAL_MS));
    expect(result.current.arriving.size).toBe(0);
  });

  it('starts over when the list changes, and does not treat a restored row as new', () => {
    const { result, rerender } = renderHook(
      ({ key, list }: { key: string; list: number[] }) => useRowMotion(key, list),
      { initialProps: { key: 'inbox', list: [3, 2, 1] } }
    );
    rerender({ key: 'inbox', list: [2, 1] });
    rerender({ key: 'inbox', list: [3, 2, 1] });
    expect(result.current.arriving.size).toBe(0);

    rerender({ key: 'starred', list: [3, 1] });
    expect([...result.current.entering]).toEqual([3, 1]);
    expect(result.current.arriving.size).toBe(0);
  });
});
