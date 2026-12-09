'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Keeps unsaved work on the page while `dirty`: a reload or a link to another site gets the
 * browser's own warning, and a click on a link inside the app (the sidebar, the header) is held
 * so the page can ask first. `onLeaveRequest` opens the page's own discard confirmation; its
 * answer calls `leave` (go where the member clicked, or `fallback` when they used the page's own
 * Back) or `stay`.
 */
export function useLeaveGuard(dirty: boolean, onLeaveRequest: () => void) {
  const router = useRouter();
  const [destination, setDestination] = useState<string | null>(null);
  const request = useRef(onLeaveRequest);
  useEffect(() => {
    request.current = onLeaveRequest;
  });

  useEffect(() => {
    if (!dirty) return undefined;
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
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('click', handleClick, true);
    };
  }, [dirty]);

  return {
    /** Leaves for the held link, or runs `fallback` when the page's own Back asked. */
    leave: (fallback: () => void) => {
      const target = destination;
      setDestination(null);
      if (target) router.push(target);
      else fallback();
    },
    /** Keeps editing; a held link is forgotten. */
    stay: () => setDestination(null),
  };
}
