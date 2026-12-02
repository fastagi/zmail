import { z } from 'zod';

const nonNegativeInt = z.number().int().min(0);

export const operatorBackupHealthStatuses = [
  'disabled',
  'never_run',
  'healthy',
  'degraded',
  'failing',
] as const;

export const operatorBackupRunStatuses = ['succeeded', 'failed'] as const;
export const operatorBackupTriggers = ['scheduled', 'manual'] as const;

export const operatorBackupStorageSchema = z.object({
  endpoint_host: z.string(),
  bucket: z.string(),
  region: z.string(),
  prefix: z.string(),
});

export const operatorBackupRetentionSchema = z.object({
  daily: nonNegativeInt,
  weekly: nonNegativeInt,
});

export const operatorBackupRunSchema = z.object({
  id: z.number().int().positive(),
  backup_id: z.string(),
  status: z.enum(operatorBackupRunStatuses),
  trigger: z.enum(operatorBackupTriggers),
  storage_key: z.string(),
  encryption: z.string(),
  size_bytes: nonNegativeInt,
  database_bytes: nonNegativeInt,
  attachments_bytes: nonNegativeInt,
  attachment_count: nonNegativeInt,
  ciphertext_sha256: z.string(),
  pruned_count: nonNegativeInt,
  duration_ms: nonNegativeInt,
  error_summary: z.string(),
  started_at: z.string(),
  completed_at: z.string(),
});

export const operatorBackupsStatusSchema = z.object({
  enabled: z.boolean(),
  status: z.enum(operatorBackupHealthStatuses),
  schedule_interval: z.string(),
  retention: operatorBackupRetentionSchema,
  storage: operatorBackupStorageSchema,
  encryption: z.string(),
  latest_successful_at: z.string().nullable(),
  latest_run: operatorBackupRunSchema.nullable(),
  recent_runs: z.array(operatorBackupRunSchema),
});

export type OperatorBackupHealthStatus = (typeof operatorBackupHealthStatuses)[number];
export type OperatorBackupRunStatus = (typeof operatorBackupRunStatuses)[number];
export type OperatorBackupTrigger = (typeof operatorBackupTriggers)[number];
export type OperatorBackupStorage = z.infer<typeof operatorBackupStorageSchema>;
export type OperatorBackupRetention = z.infer<typeof operatorBackupRetentionSchema>;
export type OperatorBackupRun = z.infer<typeof operatorBackupRunSchema>;
export type OperatorBackupsStatus = z.infer<typeof operatorBackupsStatusSchema>;
