import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  HttpAnomalySearch,
  PublicMailboxAction,
  PublicMailboxSearch,
} from '@/features/mail-operations/observability-types';
import { observabilityService } from '@/features/mail-operations/services/observability-service';

export const httpAnomaliesQueryKey = ['operator', 'http-anomalies'] as const;
export const publicMailboxesQueryKey = ['operator', 'public-mailboxes'] as const;

export function useHttpAnomalies(search: HttpAnomalySearch) {
  return useQuery({
    queryKey: [...httpAnomaliesQueryKey, search],
    queryFn: ({ signal }) => observabilityService.listAnomalies(search, signal),
    placeholderData: keepPreviousData,
  });
}

export function usePublicMailboxes(search: PublicMailboxSearch) {
  return useQuery({
    queryKey: [...publicMailboxesQueryKey, search],
    queryFn: ({ signal }) => observabilityService.listPublicMailboxes(search, signal),
    placeholderData: keepPreviousData,
  });
}

export function usePublicMailboxAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      action,
      mailboxId,
      reason,
    }: {
      action: PublicMailboxAction;
      mailboxId: number;
      reason?: string | undefined;
    }) =>
      action === 'unfreeze'
        ? observabilityService.unfreezePublicMailbox(mailboxId, reason)
        : observabilityService.freezePublicMailbox(mailboxId, reason),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: publicMailboxesQueryKey });
    },
  });
}
