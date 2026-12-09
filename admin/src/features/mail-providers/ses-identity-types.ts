import { z } from 'zod';

export const sesIdentityOutcomes = ['checked', 'rejected', 'unavailable'] as const;
export const sesIdentityCheckNames = ['identity', 'verification', 'dkim', 'mail_from'] as const;
export const sesIdentityCheckStatuses = ['pass', 'info', 'warn', 'fail'] as const;
export const sesIdentityCheckCodes = [
  'identity_missing',
  'email_identity_found',
  'domain_identity_found',
  'parent_domain_identity_found',
  'verified',
  'email_verification_pending',
  'domain_verification_pending',
  'verification_temporary_failure',
  'verification_failed',
  'verification_not_started',
  'dkim_signing',
  'dkim_signing_disabled',
  'dkim_pending',
  'dkim_failed',
  'dkim_not_started',
  'dkim_no_domain_identity',
  'mail_from_default',
  'mail_from_verified',
  'mail_from_pending',
  'mail_from_failed',
] as const;

export const sesDNSRecordSchema = z.object({
  type: z.enum(['CNAME', 'MX', 'TXT']),
  name: z.string(),
  value: z.string(),
});

export const sesIdentityCheckItemSchema = z.object({
  check: z.enum(sesIdentityCheckNames),
  status: z.enum(sesIdentityCheckStatuses),
  code: z.enum(sesIdentityCheckCodes),
  identity: z.string(),
  records: z.array(sesDNSRecordSchema).max(5),
});

export const sesIdentityCheckSchema = z.object({
  address: z.string(),
  domain: z.string(),
  region: z.string(),
  outcome: z.enum(sesIdentityOutcomes),
  provider_code: z.string(),
  provider_status: z.number().int().min(0),
  sendable: z.boolean(),
  identity: z.string(),
  identity_type: z.enum(['email_address', 'domain', '']),
  checks: z.array(sesIdentityCheckItemSchema).max(4),
  checked_at: z.string(),
});

export type SESDNSRecord = z.infer<typeof sesDNSRecordSchema>;
export type SESIdentityCheckItem = z.infer<typeof sesIdentityCheckItemSchema>;
export type SESIdentityCheck = z.infer<typeof sesIdentityCheckSchema>;
