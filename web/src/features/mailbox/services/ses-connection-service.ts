import { mailDomainSchema, sesConnectionEnvelopeSchema } from '@/features/mailbox/schemas';
import type { MailDomain, SESConnection, SESConnectionInput } from '@/features/mailbox/types';
import request from '@/http/request';

import { invalidResponse, organizationHeaders, validId } from './mailbox-service-shared';

const path = '/mail-ses-connection';

function parseConnection(value: unknown): SESConnection | null {
  const parsed = sesConnectionEnvelopeSchema.safeParse(value);
  if (!parsed.success) throw invalidResponse();
  return parsed.data.connection;
}

/** The organization's own Amazon SES connection and the domains it sends for. */
export const sesConnectionService = {
  async get(organizationId: number): Promise<SESConnection | null> {
    return parseConnection(
      await request.get<unknown>(path, { headers: organizationHeaders(organizationId) })
    );
  },

  /** Connects or replaces the credentials; the API verifies them before storing them. */
  async connect(organizationId: number, input: SESConnectionInput): Promise<SESConnection> {
    const connection = parseConnection(
      await request.put<unknown, SESConnectionInput>(path, input, {
        headers: organizationHeaders(organizationId),
      })
    );
    if (!connection) throw invalidResponse();
    return connection;
  },

  async check(organizationId: number): Promise<SESConnection> {
    const connection = parseConnection(
      await request.post<unknown>(path + '/checks', undefined, {
        headers: organizationHeaders(organizationId),
      })
    );
    if (!connection) throw invalidResponse();
    return connection;
  },

  async disconnect(organizationId: number): Promise<void> {
    await request.delete(path, { headers: organizationHeaders(organizationId) });
  },

  async bindDomain(organizationId: number, domainId: number): Promise<MailDomain> {
    validId(domainId);
    const parsed = mailDomainSchema.safeParse(
      await request.put<unknown>(`${path}/domains/${domainId}`, undefined, {
        headers: organizationHeaders(organizationId),
      })
    );
    if (!parsed.success || parsed.data.id !== domainId) throw invalidResponse();
    return parsed.data;
  },

  async unbindDomain(organizationId: number, domainId: number): Promise<void> {
    validId(domainId);
    await request.delete(`${path}/domains/${domainId}`, {
      headers: organizationHeaders(organizationId),
    });
  },
};
