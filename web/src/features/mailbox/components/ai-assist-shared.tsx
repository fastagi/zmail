'use client';

import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { cn } from '@/utils';

/** The Zmail AI mark: a four-point sparkle in the accent colour, used wherever AI wrote something. */
export function AiMark({ className = 'size-3.5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn('fill-brand', className)}
      data-ai-mark=""
    >
      <path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
    </svg>
  );
}

/** The error copy of a reading or writing help request. */
export function assistErrorKey(error: unknown) {
  if (error instanceof ApiError) {
    if (error.errorCode === ApiErrorCode.MAILBOX_TRIAGE_UNAVAILABLE) {
      return 'assist.errors.unavailable' as const;
    }
    if (error.errorCode === ApiErrorCode.MAILBOX_TRIAGE_MODEL_FAILED) {
      return 'assist.errors.modelFailed' as const;
    }
    if (error.errorCode === ApiErrorCode.COMMON_RATE_LIMITED) {
      return 'assist.errors.rateLimited' as const;
    }
  }
  return resolveMailboxErrorKey(error);
}
