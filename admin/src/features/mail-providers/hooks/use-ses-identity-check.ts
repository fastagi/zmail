import { useMutation } from '@tanstack/react-query';
import { sesIdentityService } from '@/features/mail-providers/services/ses-identity-service';
import { ApiError } from '@/http/client';
import { ApiErrorCode } from '@/http/codes';

/** A one-off SES identity read; the result belongs to the address it was run for. */
export function useSESIdentityCheck() {
  return useMutation({
    mutationFn: (address: string) => sesIdentityService.check(address),
  });
}

/** The translation key for a refused identity check. */
export function sesIdentityCheckErrorKey(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.errorCode === ApiErrorCode.MAILBOX_PROVIDER_NOT_CONFIGURED) {
      return 'mailProviders.sesIdentity.errors.notConfigured';
    }
    if (error.status === 429) {
      return 'mailProviders.sesIdentity.errors.rateLimited';
    }
    if (error.status === 422 || error.status === 400) {
      return 'mailProviders.sesIdentity.errors.invalid';
    }
  }
  return 'mailProviders.sesIdentity.errors.unavailable';
}
