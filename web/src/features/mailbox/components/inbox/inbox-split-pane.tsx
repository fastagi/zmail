'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { useT } from '@/i18n';

const minListWidth = 280;
const maxListWidth = 640;
const minReaderWidth = 320;
const narrowSplitShare = 0.55;
const keyStep = 24;

export function InboxSplitPane({
  listId,
  list,
  reader,
}: {
  listId: string;
  list: ReactNode;
  reader: ReactNode;
}) {
  const t = useT('mailbox');
  const splitRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const [preferredWidth, setPreferredWidth] = useState<number>();
  const [dragging, setDragging] = useState(false);
  const [range, setRange] = useState({ min: minListWidth, max: maxListWidth, current: 380 });

  useEffect(() => {
    const split = splitRef.current;
    const listPane = document.getElementById(listId);
    if (!split || !listPane) return;

    const observer = new ResizeObserver(() => {
      const current = Math.round(listPane.getBoundingClientRect().width);
      if (!current) return;
      const available = split.clientWidth;
      const max = Math.min(
        maxListWidth,
        Math.floor(Math.max(available * narrowSplitShare, available - minReaderWidth))
      );
      setRange({ min: Math.min(minListWidth, max), max, current: Math.min(current, max) });
    });
    observer.observe(split);
    observer.observe(listPane);
    return () => observer.disconnect();
  }, [listId]);

  function resize(width: number) {
    setPreferredWidth(Math.min(range.max, Math.max(range.min, width)));
  }

  const label = t('inbox.resizeList');
  return (
    <div
      ref={splitRef}
      className="flex min-w-0 flex-1"
      style={
        {
          '--inbox-list-width': preferredWidth === undefined ? undefined : `${preferredWidth}px`,
          '--inbox-list-max': `min(${maxListWidth}px, max(${narrowSplitShare * 100}%, calc(100% - ${minReaderWidth}px)))`,
        } as CSSProperties
      }
    >
      {list}
      <div
        role="separator"
        aria-label={label}
        aria-controls={listId}
        aria-orientation="vertical"
        aria-valuemin={range.min}
        aria-valuemax={range.max}
        aria-valuenow={range.current}
        title={label}
        tabIndex={0}
        data-dragging={dragging || undefined}
        className="relative z-10 mx-[-6px] my-2.5 hidden w-3 shrink-0 cursor-col-resize touch-none select-none focus-ring after:absolute after:inset-y-0 after:left-1/2 after:w-px after:bg-border-main hover:after:bg-brand focus-visible:after:bg-brand data-[dragging]:after:bg-brand lg:block"
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startWidth: range.current,
          };
          setDragging(true);
        }}
        onPointerMove={event => {
          const active = drag.current;
          if (active?.pointerId === event.pointerId) {
            resize(active.startWidth + event.clientX - active.startX);
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null;
          setDragging(false);
        }}
        onDoubleClick={() => setPreferredWidth(undefined)}
        onKeyDown={event => {
          switch (event.key) {
            case 'ArrowLeft':
              resize(range.current - keyStep);
              break;
            case 'ArrowRight':
              resize(range.current + keyStep);
              break;
            case 'Home':
              resize(range.min);
              break;
            case 'End':
              resize(range.max);
              break;
            case 'Enter':
              setPreferredWidth(undefined);
              break;
            default:
              return;
          }
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      {reader}
    </div>
  );
}
