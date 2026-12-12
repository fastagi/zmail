'use client';

import { useLayoutEffect, useRef, useState } from 'react';

/** Tracks the selected tab in a tablist so one underline can slide between tabs. */
export function useTabIndicator(deps: readonly unknown[]) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const active = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      setIndicator(active ? { left: active.offsetLeft, width: active.offsetWidth } : null);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { listRef, indicator };
}

export function InboxTabIndicator({
  indicator,
}: {
  indicator: { left: number; width: number } | null;
}) {
  if (!indicator) return null;
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-text-main transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
      style={{ width: indicator.width, transform: `translateX(${indicator.left}px)` }}
    />
  );
}
