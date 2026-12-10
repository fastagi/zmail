'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

// Marks the extra history entry the guard keeps on top while there is unsaved work.
const GUARD_ENTRY = '__zmailLeaveGuard';
// The held "destination" when the browser's Back asked to leave.
const BROWSER_BACK = '\u0000back';

function onGuardEntry(): boolean {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && GUARD_ENTRY in state;
}

function pushGuardEntry() {
  // Keeping Next's own state on the entry lets its router treat it as the same page.
  const state: unknown = window.history.state;
  window.history.pushState(
    { ...(typeof state === 'object' && state !== null ? state : {}), [GUARD_ENTRY]: true },
    '',
    window.location.href
  );
}

/**
 * Keeps unsaved work on the page while `dirty`: a reload or a link to another site gets the
 * browser's own warning, and a click on a link inside the app (the sidebar, the header) is held
 * so the page can ask first. The browser's Back is held too: an extra entry for the same URL sits
 * on top of the history, so Back only pops it, and the guard puts it back and asks.
 * `onLeaveRequest` opens the page's own discard confirmation; its answer calls `leave` (go where
 * the member was going, or `fallback` when they used the page's own Back) or `stay`.
 */
export function useLeaveGuard(dirty: boolean, onLeaveRequest: () => void) {
  const router = useRouter();
  const [destination, setDestination] = useState<string | null>(null);
  const releasing = useRef(false);
  const request = useRef(onLeaveRequest);
  useEffect(() => {
    request.current = onLeaveRequest;
  });

  useEffect(() => {
    if (!dirty) return undefined;
    releasing.current = false;
    // Already on the entry (a second edit session, or React re-running the effect): keep one.
    if (!onGuardEntry()) pushGuardEntry();
    const handlePopState = () => {
      if (releasing.current) {
        releasing.current = false;
        return;
      }
      pushGuardEntry();
      setDestination(BROWSER_BACK);
      request.current();
    };
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    // Capture on the document runs before React's own listeners, so a Next `<Link>` never starts
    // its client-side navigation for a held click.
    const handleClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if ((anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href, window.location.href);
      // Another site unloads the page, which the browser warning above covers.
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setDestination(`${url.pathname}${url.search}${url.hash}`);
      request.current();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('click', handleClick, true);
    window.addEventListener('popstate', handlePopState);
    // The entry stays after the work is saved: Back from it is a no-op on the same page, while
    // taking it off here could land after the next edit put a new one up.
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('click', handleClick, true);
    };
  }, [dirty]);

  return {
    /** Leaves for the held link, or runs `fallback` when the page's own Back asked. */
    leave: (fallback: () => void) => {
      const target = destination;
      setDestination(null);
      if (target === BROWSER_BACK) {
        // Past the guard entry and the page itself, to where Back was going.
        releasing.current = true;
        window.history.go(-2);
      } else if (target) router.push(target);
      else {
        // The page's own Back stays on this URL, so the guard entry is not needed any more.
        if (onGuardEntry()) {
          releasing.current = true;
          window.history.back();
        }
        fallback();
      }
    },
    /** Keeps editing; a held link is forgotten. */
    stay: () => setDestination(null),
  };
}
