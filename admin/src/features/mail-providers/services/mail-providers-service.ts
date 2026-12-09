import type { z } from 'zod';
import {
  operatorMailProviderTestSendSchema,
  operatorMailProvidersSchema,
  operatorSESDeliveryEventsSchema,
  type MailProviderTestSendInput,
  type OperatorMailProviderTestSend,
  type OperatorMailProviders,
  type OperatorSESDeliveryEvents,
} from '@/features/mail-providers/types';
import { http } from '@/http/client';
import {
  assertContract,
  type Accepts,
  type ContractData,
  type ContractRequest,
  type Sends,
} from '@/http/contract';

export const mailProvidersService = {
  status(signal?: AbortSignal): Promise<OperatorMailProviders> {
    return http.get('/v1/operator/mail-providers', {
      schema: operatorMailProvidersSchema,
      ...(signal ? { signal } : {}),
    });
  },

  sesEvents(signal?: AbortSignal): Promise<OperatorSESDeliveryEvents> {
    return http.get('/v1/operator/mail-providers/ses-events', {
      schema: operatorSESDeliveryEventsSchema,
      ...(signal ? { signal } : {}),
    });
  },

  testSend(input: MailProviderTestSendInput): Promise<OperatorMailProviderTestSend> {
    const from = input.from?.trim();
    return http.post(
      '/v1/operator/mail-providers/test-sends',
      { provider: input.provider, to: input.to.trim(), ...(from ? { from } : {}) },
      { schema: operatorMailProviderTestSendSchema },
    );
  },
};

// Fails type-check when contracts/openapi.yaml and these schemas disagree.
assertContract<
  Accepts<
    z.input<typeof operatorMailProvidersSchema>,
    ContractData<'getOperatorMailProviders', 200>
  >
>();
assertContract<
  Sends<
    { provider: MailProviderTestSendInput['provider']; to: string; from?: string },
    ContractRequest<'sendOperatorMailProviderTest'>
  >
>();
assertContract<
  Accepts<
    z.input<typeof operatorMailProviderTestSendSchema>,
    ContractData<'sendOperatorMailProviderTest', 200>
  >
>();
assertContract<
  Accepts<
    z.input<typeof operatorSESDeliveryEventsSchema>,
    ContractData<'listOperatorSESDeliveryEvents', 200>
  >
>();
