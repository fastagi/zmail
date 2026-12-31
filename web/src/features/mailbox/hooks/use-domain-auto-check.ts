'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '@/http/request';

/** DNS changes often show within a minute, so the first checks come close together. */
const EAGER_MS = 15_000;
const EAGER_FOR_MS = 60_000;
const STEADY_MS = 60_000;
/** Then the page stops asking; the API's own background checks go on where they cover the domain. */
const STOP_AFTER_MS = 10 * 60_000;

export interface DomainAutoCheck {
  checking: boolean;
  /** The last check could not run; nothing about the domain changed. */
  error: unknown;
  /** The server asked for a pause, so the page checks only when told to. */
  limited: boolean;
  /** The page has stopped checking by itself. */
  stopped: boolean;
  /** Checks at once and starts the pace over. */
  checkNow: () => void;
}

/**
 * Checks a domain while someone watches the page: every 15 seconds for a minute, then every minute,
 * for ten minutes. A hidden page stops at once and goes on when it shows again. A `429` ends it.
 */
export function useDomainAutoCheck(
  check: () => Promise<unknown>,
  { enabled }: { enabled: boolean }
): DomainAutoCheck {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [limited, setLimited] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [round, setRound] = useState(0);
  const latest = useRef(check);
  const running = useRef(false);
  useEffect(() => {
    latest.current = check;
  });

  useEffect(() => {
    if (!enabled) return undefined;
    const startedAt = Date.now();
    let timer: number | undefined;
    let ended = false;

    const run = async () => {
      // One check at a time, also across a restart.
      if (!running.current) {
        running.current = true;
        setChecking(true);
        try {
          await latest.current();
          setError(null);
        } catch (failure) {
          setError(failure);
          if (failure instanceof ApiError && failure.status === 429) {
            ended = true;
            setLimited(true);
          }
        } finally {
          running.current = false;
          setChecking(false);
        }
      }
      schedule();
    };
    const schedule = () => {
      window.clearTimeout(timer);
      if (ended || document.visibilityState === 'hidden') return;
      const elapsed = Date.now() - startedAt;
      if (elapsed >= STOP_AFTER_MS) {
        ended = true;
        setStopped(true);
        return;
      }
      timer = window.setTimeout(() => void run(), elapsed < EAGER_FOR_MS ? EAGER_MS : STEADY_MS);
    };
    const handleVisibility = () => schedule();

    if (document.visibilityState !== 'hidden') timer = window.setTimeout(() => void run(), 0);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      ended = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled, round]);

  const checkNow = useCallback(() => {
    setLimited(false);
    setStopped(false);
    setRound(value => value + 1);
  }, []);

  return { checking, error, limited, stopped, checkNow };
}
