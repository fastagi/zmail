import type { z } from 'zod';
import { operatorBackupsStatusSchema, type OperatorBackupsStatus } from '@/features/backups/types';
import { http } from '@/http/client';
import { assertContract, type Accepts, type ContractData } from '@/http/contract';

export const backupsService = {
  status(signal?: AbortSignal): Promise<OperatorBackupsStatus> {
    return http.get('/v1/operator/backups', {
      schema: operatorBackupsStatusSchema,
      ...(signal ? { signal } : {}),
    });
  },
};

// Fails type-check when contracts/openapi.yaml and this schema disagree.
assertContract<
  Accepts<
    z.input<typeof operatorBackupsStatusSchema>,
    ContractData<'getOperatorBackupsStatus', 200>
  >
>();
