import { describe, expect, it } from 'vitest';

import type { InboxItem, MailDomainPreview } from '@/features/mailbox/types';
import {
  capabilityFor,
  chooseDomain,
  deriveStep,
  extractDomain,
  isOutsideMail,
  isPublicMailDomain,
  isSentOutside,
  isSwitching,
  looksLikeDomain,
  mailboxesOn,
  readStep,
  resolveStep,
  setupStages,
  type SetupFacts,
} from '@/features/mailbox/utils/setup-step';
import { mxService } from '@/features/mailbox/utils/mx-services';
import { ownDNSDomain, ownDNSRecords, setupMailbox } from '@/test/fixtures/mail-setup';

const verifiedAt = '2026-12-20T10:00:00Z';
const ready = ownDNSDomain({
  status: 'verified',
  verified_at: verifiedAt,
  records: ownDNSRecords('ok'),
});

function facts(overrides: Partial<SetupFacts> = {}): SetupFacts {
  return { domain: ready, mailboxCount: 1, received: false, sent: false, ...overrides };
}

const zone = {
  id: 3,
  name: 'acme.example',
  status: 'pending' as const,
  name_servers: ['ada.ns.example', 'bob.ns.example'],
  original_name_servers: [],
  activated_at: null,
  last_checked_at: null,
  created_at: verifiedAt,
};

describe('where the setup stands', () => {
  it('starts with the domain', () => {
    expect(deriveStep(facts({ domain: undefined, mailboxCount: 0 }))).toBe('domain');
  });

  it('asks for DNS changes while only a person can make them', () => {
    expect(deriveStep(facts({ domain: ownDNSDomain() }))).toBe('records');
    expect(
      deriveStep(facts({ domain: ownDNSDomain({ dns_mode: 'cloudflare_managed', zone }) }))
    ).toBe('records');
  });

  it('only checks where Zmail adds the records itself', () => {
    expect(deriveStep(facts({ domain: ownDNSDomain({ dns_mode: 'cloudflare_operator' }) }))).toBe(
      'check'
    );
    expect(deriveStep(facts({ domain: ownDNSDomain({ setting_up: true }) }))).toBe('check');
  });

  it('shows the check again when a record that worked is gone', () => {
    const records = ownDNSRecords('ok').map(record =>
      record.purpose === 'dmarc' ? { ...record, status: 'missing' as const } : record
    );
    expect(deriveStep(facts({ domain: ownDNSDomain({ verified_at: verifiedAt, records }) }))).toBe(
      'check'
    );
  });

  it('then mailboxes, the test, and the end', () => {
    expect(deriveStep(facts({ mailboxCount: 0 }))).toBe('mailboxes');
    expect(deriveStep(facts())).toBe('test');
    expect(deriveStep(facts({ received: true }))).toBe('test');
    expect(deriveStep(facts({ sent: true }))).toBe('test');
    expect(deriveStep(facts({ received: true, sent: true }))).toBe('done');
  });

  it('offers the switch once a send-only domain has its mailboxes', () => {
    const sendOnly = { ...ready, capability: 'send_only' as const };
    expect(deriveStep(facts({ domain: sendOnly, mailboxCount: 0 }))).toBe('mailboxes');
    expect(deriveStep(facts({ domain: sendOnly }))).toBe('switch');
    expect(setupStages(true)).toContain('switch');
    expect(setupStages(false)).not.toContain('switch');
  });

  it('tells a switch under way from a record that broke', () => {
    const missing = (purpose: string) =>
      ownDNSDomain({
        verified_at: verifiedAt,
        records: ownDNSRecords('ok').map(record =>
          record.purpose === purpose ? { ...record, status: 'missing' as const } : record
        ),
      });
    expect(deriveStep(facts({ domain: missing('receiving') }))).toBe('switch');
    expect(deriveStep(facts({ domain: missing('sending') }))).toBe('check');
    // A domain that never worked is being set up, not switched.
    expect(isSwitching({ ...missing('receiving'), verified_at: null })).toBe(false);
  });

  it('opens finished steps again, and sends the others to what is left', () => {
    const all = facts({ received: true, sent: true });
    expect(resolveStep('records', 'done', all)).toEqual({ step: 'records', blocked: false });
    expect(resolveStep(null, 'done', all)).toEqual({ step: 'done', blocked: false });
    const pending = facts({ domain: ownDNSDomain(), mailboxCount: 0 });
    expect(resolveStep('mailboxes', 'records', pending)).toEqual({
      step: 'records',
      blocked: true,
    });
    expect(resolveStep('test', 'mailboxes', facts({ mailboxCount: 0 }))).toEqual({
      step: 'mailboxes',
      blocked: true,
    });
    expect(readStep('mailboxes')).toBe('mailboxes');
    expect(readStep('nonsense')).toBeNull();
  });

  it('carries on with the named domain, else an unfinished one, else the default', () => {
    const pending = ownDNSDomain({ id: 2, name: 'b.example' });
    const other = { ...ready, id: 3, name: 'c.example', default: true };
    expect(chooseDomain([ready, pending, other], 3)?.id).toBe(3);
    expect(chooseDomain([ready, pending, other], null)?.id).toBe(2);
    expect(chooseDomain([ready, pending, other], 99)?.id).toBe(2);
    expect(chooseDomain([ready, other], null)?.id).toBe(3);
    expect(chooseDomain([], null)).toBeUndefined();
  });
});

describe('never touching mail that arrives elsewhere', () => {
  const preview = (
    existing_mx: string[],
    suggested_capability: MailDomainPreview['suggested_capability'] = 'send_receive'
  ): MailDomainPreview => ({
    name: 'acme.example',
    apex: 'acme.example',
    existing_mx,
    suggested_capability,
  });

  it('follows the lookup when it found mail servers', () => {
    expect(capabilityFor(preview(['mx.old.example'], 'send_only'), 'no')).toBe('send_only');
    expect(capabilityFor(preview(['inbound.zmail.example']), null)).toBe('send_receive');
  });

  it.each([
    ['an empty list', preview([])],
    ['a failed lookup', null],
  ])('asks after %s, and only a clear no receives mail here', (_name, found) => {
    expect(capabilityFor(found, null)).toBeNull();
    expect(capabilityFor(found, 'yes')).toBe('send_only');
    expect(capabilityFor(found, 'unsure')).toBe('send_only');
    expect(capabilityFor(found, 'no')).toBe('send_receive');
  });
});

describe('what counts as proof', () => {
  const ids = new Set([4]);
  const item = (overrides: Partial<InboxItem>) =>
    ({
      id: 1,
      mailbox_id: 4,
      direction: 'inbound',
      status: 'received',
      from: { name: '', address: 'ana@outside.example' },
      to: ['support@acme.example'],
      created_at: verifiedAt,
      ...overrides,
    }) as InboxItem;

  it('takes inbound mail only from outside the domain and only in its mailboxes', () => {
    expect(isOutsideMail(item({}), 'acme.example', ids)).toBe(true);
    const inside = item({ from: { name: '', address: 'Bob@ACME.example' } });
    expect(isOutsideMail(inside, 'acme.example', ids)).toBe(false);
    expect(isOutsideMail(item({ mailbox_id: 5 }), 'acme.example', ids)).toBe(false);
  });

  it('takes outbound mail only once it left, to someone outside', () => {
    const out = { direction: 'outbound' as const, to: ['ana@outside.example'] };
    expect(isSentOutside(item({ ...out, status: 'sent' }), 'acme.example', ids)).toBe(true);
    expect(isSentOutside(item({ ...out, status: 'queued' }), 'acme.example', ids)).toBe(false);
    expect(
      isSentOutside(item({ ...out, status: 'sent', to: ['bob@acme.example'] }), 'acme.example', ids)
    ).toBe(false);
  });

  it('leaves outside accounts connected for reading out of the mailboxes', () => {
    const own = setupMailbox(1, 'support@acme.example');
    const connected = { ...setupMailbox(2, 'old@acme.example'), origin: 'connected' as const };
    const elsewhere = setupMailbox(3, 'me@zmail.example');
    expect(mailboxesOn([own, connected, elsewhere], 'acme.example')).toEqual([own]);
  });
});

describe('the domain in what was typed', () => {
  it.each([
    ['acme.com', 'acme.com'],
    [' https://www.Acme.com/about?x=1 ', 'acme.com'],
    ['alice@acme.com', 'acme.com'],
    ['Alice <alice@mail.acme.com>', 'mail.acme.com'],
    ['http://acme.com:8080', 'acme.com'],
    ['acme.com.', 'acme.com'],
    ['www.com', 'www.com'],
  ])('reads %s as %s', (raw, domain) => {
    expect(extractDomain(raw)).toBe(domain);
  });

  it('tells names, nonsense, and public mail services apart', () => {
    expect(looksLikeDomain('acme.com')).toBe(true);
    expect(looksLikeDomain('公司.cn')).toBe(true);
    expect(looksLikeDomain('acme')).toBe(false);
    expect(looksLikeDomain('')).toBe(false);
    expect(isPublicMailDomain('gmail.com')).toBe(true);
    expect(isPublicMailDomain('acme.com')).toBe(false);
  });
});

describe('the service behind MX hosts', () => {
  it.each([
    ['aspmx.l.google.com.', 'google'],
    ['acme-com.mail.protection.outlook.com', 'microsoft'],
    ['mxbiz1.qq.com', 'tencent'],
    ['evilqq.com', null],
    ['mx.old.example', null],
  ])('reads %s as %s', (host, service) => {
    expect(mxService([host])).toBe(service);
  });
});
