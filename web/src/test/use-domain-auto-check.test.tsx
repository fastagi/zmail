import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDomainAutoCheck } from '@/features/mailbox/hooks/use-domain-auto-check';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';

const check = vi.fn<() => Promise<unknown>>();
let visibility: DocumentVisibilityState = 'visible';

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const show = (state: DocumentVisibilityState) =>
  act(async () => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  });

describe('checking while the page is open', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    check.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('checks every 15 seconds for a minute, then every minute, and stops after ten', async () => {
    const { result } = renderHook(() => useDomainAutoCheck(check, { enabled: true }));
    await pass(0);
    expect(check).toHaveBeenCalledTimes(1);
    await pass(60_000);
    expect(check).toHaveBeenCalledTimes(5);
    await pass(59_000);
    expect(check).toHaveBeenCalledTimes(5);
    await pass(1_000);
    expect(check).toHaveBeenCalledTimes(6);
    await pass(10 * 60_000);
    const total = check.mock.calls.length;
    expect(result.current.stopped).toBe(true);
    await pass(10 * 60_000);
    expect(check).toHaveBeenCalledTimes(total);

    act(() => result.current.checkNow());
    await pass(0);
    expect(check).toHaveBeenCalledTimes(total + 1);
    expect(result.current.stopped).toBe(false);
  });

  it('rests while the page is hidden', async () => {
    renderHook(() => useDomainAutoCheck(check, { enabled: true }));
    await pass(0);
    await show('hidden');
    await pass(5 * 60_000);
    expect(check).toHaveBeenCalledTimes(1);
    await show('visible');
    await pass(60_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('ends at a 429 until asked again, and goes on after other failures', async () => {
    check.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useDomainAutoCheck(check, { enabled: true }));
    await pass(0);
    expect(result.current.error).toBeInstanceOf(Error);
    check.mockRejectedValueOnce(
      new ApiError('slow down', ApiErrorCode.COMMON_RATE_LIMITED, 429)
    );
    await pass(15_000);
    expect(result.current.limited).toBe(true);
    await pass(5 * 60_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('does nothing when there is nothing to check', async () => {
    renderHook(() => useDomainAutoCheck(check, { enabled: false }));
    await pass(60_000);
    expect(check).not.toHaveBeenCalled();
  });
});
