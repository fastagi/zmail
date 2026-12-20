import type { MailDomain, MailDomainRecord } from '@/features/mailbox/types';

const name = 'acme.example';

function record(
  purpose: MailDomainRecord['purpose'],
  type: string,
  relative: string,
  content: string,
  extra: Partial<MailDomainRecord> = {}
): MailDomainRecord {
  return {
    purpose,
    type,
    name: relative === '@' ? name : `${relative}.${name}`,
    relative_name: relative,
    content,
    status: 'missing',
    ...extra,
  };
}

/** The nine records the API lists for a receiving own-DNS domain, in its order. */
export function ownDNSRecords(status: MailDomainRecord['status'] = 'missing'): MailDomainRecord[] {
  const all = [
    record('verification', 'TXT', '_zmail-verify', 'zmail-verify=token'),
    record('receiving', 'MX', '@', 'inbound-smtp.eu-west-1.amazonaws.com', { priority: 10 }),
    record('sending', 'CNAME', 'a1._domainkey', 'a1.dkim.amazonses.com'),
    record('sending', 'CNAME', 'a2._domainkey', 'a2.dkim.amazonses.com'),
    record('sending', 'CNAME', 'a3._domainkey', 'a3.dkim.amazonses.com'),
    record('sending', 'MX', 'zmail-bounce', 'feedback-smtp.eu-west-1.amazonaws.com', {
      priority: 10,
    }),
    record('sending', 'TXT', 'zmail-bounce', 'v=spf1 include:amazonses.com ~all'),
    record('sending', 'TXT', '@', 'v=spf1 include:amazonses.com ~all'),
    record('dmarc', 'TXT', '_dmarc', 'v=DMARC1; p=none;'),
  ];
  return all.map(item => ({ ...item, status }));
}

/** A pending own-DNS domain as `GET /v1/mail-domains` answers it. */
export function ownDNSDomain(overrides: Partial<MailDomain> = {}): MailDomain {
  return {
    id: 9,
    name,
    zone_name: name,
    capability: 'send_receive',
    dns_mode: 'external_dns_ses',
    zone: null,
    status: 'pending',
    records: ownDNSRecords(),
    setting_up: false,
    zone_check_limited: false,
    default: false,
    mailbox_count: 0,
    ses_connection_bound: false,
    checked_at: '2026-12-20T10:00:00Z',
    verified_at: null,
    created_at: '2026-12-20T09:00:00Z',
    ...overrides,
  };
}
