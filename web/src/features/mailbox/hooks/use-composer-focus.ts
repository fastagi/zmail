import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Remembers what had the focus before a floating composer took it; the returned function gives it
 * back once the composer has closed.
 */
export function useReturnFocus(enabled: boolean): () => void {
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!enabled) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) previous.current = active;
  }, [enabled]);
  return () => {
    if (enabled && previous.current?.isConnected) previous.current.focus();
  };
}

/** Escape closes the composer from inside it, from the bare page, or anywhere once it is expanded. */
export function useComposerEscape({
  enabled,
  expanded,
  dialogRef,
  onDismiss,
}: {
  enabled: boolean;
  expanded: boolean;
  dialogRef: RefObject<HTMLDivElement | null>;
  onDismiss: () => void;
}) {
  const handleEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    const target = event.target;
    const insideComposer = target instanceof Node && dialogRef.current?.contains(target) === true;
    const onDocument = target === document.body || target === document || target === window;
    if (expanded || insideComposer || onDocument) {
      event.preventDefault();
      onDismiss();
    }
  });
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [enabled]);
}
