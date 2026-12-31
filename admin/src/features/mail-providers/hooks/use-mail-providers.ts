import { useMutation, useQuery } from '@tanstack/react-query';
import { mailProvidersService } from '@/features/mail-providers/services/mail-providers-service';
import type { MailProviderTestSendInput } from '@/features/mail-providers/types';
import { ApiError } from '@/http/client';
import { ApiErrorCode } from '@/http/codes';

export const mailProvidersQueryKey = ['operator', 'mail-providers'] as const;

export function useOperatorMailProviders(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: mailProvidersQueryKey,
    queryFn: ({ signal }) => mailProvidersService.status(signal),
    enabled: options.enabled ?? true,
  });
}

export const sesEventsQueryKey = ['operator', 'mail-providers', 'ses-events'] as const;

export function useOperatorSESEvents(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: sesEventsQueryKey,
    queryFn: ({ signal }) => mailProvidersService.sesEvents(signal),
    enabled: options.enabled ?? true,
  });
}

export function useMailProviderTestSend() {
  return useMutation({
    mutationFn: (input: MailProviderTestSendInput) => mailProvidersService.testSend(input),
  });
}

/** The session is valid but its grant does not cover provider status. */
export function isMailProvidersCapabilityError(error: unknown): boolean {
  return error instanceof ApiError && error.errorCode === ApiErrorCode.OPERATOR_CAPABILITY_REQUIRED;
}

/** The translation key for a refused test send. */
export function testSendErrorKey(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.errorCode === ApiErrorCode.MAILBOX_PROVIDER_NOT_CONFIGURED) {
      return 'mailProviders.test.errors.notConfigured';
    }
    if (error.status === 429) {
      return 'mailProviders.test.errors.rateLimited';
    }
    if (error.status === 422 || error.status === 400) {
      return 'mailProviders.test.errors.invalid';
    }
  }
  return 'mailProviders.test.errors.unavailable';
}
