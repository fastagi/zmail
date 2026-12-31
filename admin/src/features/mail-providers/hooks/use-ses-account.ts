import { useQuery } from '@tanstack/react-query';
import { sesAccountService } from '@/features/mail-providers/services/ses-account-service';

export const sesAccountQueryKey = ['operator', 'mail-providers', 'ses-account'] as const;

/** Reads the SES account status; each read calls SES, so an answer is kept for a minute. */
export function useSESAccount(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: sesAccountQueryKey,
    queryFn: ({ signal }) => sesAccountService.get(signal),
    enabled: options.enabled ?? true,
    staleTime: 60_000,
    retry: false,
  });
}
