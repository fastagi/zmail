import { normalizeRecipient, splitRecipients } from '@/features/mailbox/schemas';

/** The addresses of each recipient field that are not plain email addresses. */
export interface BadRecipients {
  to: string[];
  cc: string[];
  bcc: string[];
}

export const noBadRecipients: BadRecipients = { to: [], cc: [], bcc: [] };

/** The addresses written in one field that are not plain email addresses. */
export function invalidRecipients(value: string): string[] {
  return splitRecipients(value).filter(address => normalizeRecipient(address) === null);
}
