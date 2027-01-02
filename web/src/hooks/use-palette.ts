'use client';

import { useCallback, useSyncExternalStore } from 'react';

import {
  DEFAULT_PALETTE,
  PALETTE_STORAGE_KEY,
  resolvePalette,
  type Palette,
} from '@/config/palettes';

const listeners = new Set<() => void>();

function apply(palette: Palette) {
  document.documentElement.dataset.palette = palette;
  listeners.forEach(listener => listener());
}

/** Another tab changed the theme. */
function handleStorage(event: StorageEvent) {
  if (event.key === PALETTE_STORAGE_KEY) apply(resolvePalette(event.newValue));
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener('storage', handleStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('storage', handleStorage);
  };
}

const getSnapshot = () => resolvePalette(document.documentElement.dataset.palette);
const getServerSnapshot = () => DEFAULT_PALETTE;

/** The colour theme in use on this device, and a setter that applies it at once. */
export function usePalette() {
  const palette = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setPalette = useCallback((next: Palette) => {
    try {
      localStorage.setItem(PALETTE_STORAGE_KEY, next);
    } catch {
      // Storage is blocked: the theme still applies until the page is reloaded.
    }
    apply(next);
  }, []);

  return { palette, setPalette };
}
