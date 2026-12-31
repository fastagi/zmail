'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { LOCAL_ERROR_HANDLING_META } from '@/config/query-meta';
import { mailboxKeys, validId } from '@/features/mailbox/hooks/mailbox-keys';
import { sesConnectionService } from '@/features/mailbox/services/ses-connection-service';
import type { MailDomain, SESConnection, SESConnectionInput } from '@/features/mailbox/types';

/** The organization's own Amazon SES connection; `null` when it has none. */
export function useSESConnection(organizationId: number) {
  return useQuery({
    queryKey: mailboxKeys.sesConnection(organizationId),
    queryFn: () => sesConnectionService.get(organizationId),
    enabled: validId(organizationId),
    retry: false,
    meta: LOCAL_ERROR_HANDLING_META,
  });
}

/** Connect, rotate, check, disconnect, and bind or unbind domains, keeping the caches in step. */
export function useSESConnectionActions(organizationId: number) {
  const queryClient = useQueryClient();
  const storeConnection = (connection: SESConnection | null) =>
    queryClient.setQueryData(mailboxKeys.sesConnection(organizationId), connection);
  const refreshDomains = () =>
    queryClient.invalidateQueries({ queryKey: mailboxKeys.mailDomains(organizationId) });
  const storeDomain = (domain: MailDomain) =>
    queryClient.setQueryData<MailDomain[]>(mailboxKeys.mailDomains(organizationId), current =>
      current?.map(item => (item.id === domain.id ? domain : item))
    );

  return {
    connect: useMutation({
      mutationFn: (input: SESConnectionInput) =>
        sesConnectionService.connect(organizationId, input),
      meta: LOCAL_ERROR_HANDLING_META,
      onSuccess: storeConnection,
    }),
    check: useMutation({
      mutationFn: () => sesConnectionService.check(organizationId),
      meta: LOCAL_ERROR_HANDLING_META,
      onSuccess: storeConnection,
    }),
    disconnect: useMutation({
      mutationFn: () => sesConnectionService.disconnect(organizationId),
      meta: LOCAL_ERROR_HANDLING_META,
      onSuccess: () => storeConnection(null),
    }),
    bind: useMutation({
      mutationFn: (domainId: number) => sesConnectionService.bindDomain(organizationId, domainId),
      meta: LOCAL_ERROR_HANDLING_META,
      onSuccess: storeDomain,
      onSettled: refreshDomains,
    }),
    unbind: useMutation({
      mutationFn: (domainId: number) => sesConnectionService.unbindDomain(organizationId, domainId),
      meta: LOCAL_ERROR_HANDLING_META,
      onSettled: refreshDomains,
    }),
  };
}
