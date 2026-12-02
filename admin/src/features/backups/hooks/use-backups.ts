import { useQuery } from '@tanstack/react-query';
import { backupsService } from '@/features/backups/services/backups-service';
import { ApiError } from '@/http/client';
import { ApiErrorCode } from '@/http/codes';

export const backupsQueryKey = ['operator', 'backups'] as const;

export function useOperatorBackupsStatus() {
  return useQuery({
    queryKey: backupsQueryKey,
    queryFn: ({ signal }) => backupsService.status(signal),
  });
}

/** The session is valid but its grant does not cover operator backup status. */
export function isBackupCapabilityError(error: unknown): boolean {
  return error instanceof ApiError && error.errorCode === ApiErrorCode.OPERATOR_CAPABILITY_REQUIRED;
}
