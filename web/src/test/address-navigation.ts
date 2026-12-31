import { useSyncExternalStore } from 'react';
import { vi } from 'vitest';

/**
 * `next/navigation` for tests whose component keeps its state in the address: like Next, it
 * reports `history.pushState`, `history.replaceState`, and Back to `useSearchParams`.
 *
 * `vi.mock('next/navigation', async () => (await import('./address-navigation')).navigation)`
 */
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

for (const method of ['pushState', 'replaceState'] as const) {
  const original = window.history[method].bind(window.history);
  window.history[method] = (...args) => {
    original(...args);
    notify();
  };
}
window.addEventListener('popstate', notify);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const navigation = {
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () =>
    new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
};
