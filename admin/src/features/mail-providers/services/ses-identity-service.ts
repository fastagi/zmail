import type { z } from 'zod';
import {
  sesIdentityCheckSchema,
  type SESIdentityCheck,
} from '@/features/mail-providers/ses-identity-types';
import { http } from '@/http/client';
import {
  assertContract,
  type Accepts,
  type ContractData,
  type ContractRequest,
  type Sends,
} from '@/http/contract';

export const sesIdentityService = {
  /** Reads the SES identities covering one From address; an empty address checks the default. */
  check(address?: string): Promise<SESIdentityCheck> {
    const trimmed = address?.trim();
    return http.post(
      '/v1/operator/mail-providers/ses-identity-checks',
      trimmed ? { address: trimmed } : {},
      { schema: sesIdentityCheckSchema },
    );
  },
};

// Fails type-check when contracts/openapi.yaml and these schemas disagree.
assertContract<
  Sends<{ address?: string }, ContractRequest<'checkOperatorMailProviderSESIdentity'>>
>();
assertContract<
  Accepts<
    z.input<typeof sesIdentityCheckSchema>,
    ContractData<'checkOperatorMailProviderSESIdentity', 200>
  >
>();
