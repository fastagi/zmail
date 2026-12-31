import { z } from 'zod';
import { http } from '@/http/client';
import { assertContract, type Accepts, type ContractData } from '@/http/contract';

export const sesAccountOutcomes = ['ok', 'rejected', 'unavailable'] as const;

export const operatorSESAccountSchema = z.object({
  region: z.string(),
  outcome: z.enum(sesAccountOutcomes),
  provider_code: z.string(),
  provider_status: z.number().int().min(0),
  account: z
    .object({
      production_access_enabled: z.boolean(),
      sending_enabled: z.boolean(),
      enforcement_status: z.string(),
      send_quota: z.object({
        max_24_hour_send: z.number(),
        max_send_rate: z.number(),
        sent_last_24_hours: z.number(),
      }),
    })
    .nullable(),
  checked_at: z.string(),
});

export type OperatorSESAccount = z.infer<typeof operatorSESAccountSchema>;

export const sesAccountService = {
  get(signal?: AbortSignal): Promise<OperatorSESAccount> {
    return http.get('/v1/operator/mail-providers/ses-account', {
      schema: operatorSESAccountSchema,
      ...(signal ? { signal } : {}),
    });
  },
};

// Fails type-check when contracts/openapi.yaml and this schema disagree.
assertContract<
  Accepts<z.input<typeof operatorSESAccountSchema>, ContractData<'getOperatorSESAccount', 200>>
>();
