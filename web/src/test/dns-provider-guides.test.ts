import { describe, expect, it } from 'vitest';

import { recordsHandoff } from '@/features/mailbox/utils/dns-handoff';
import {
  dnsProviderGuide,
  isKnownDnsProvider,
  providerHost,
  providerValue,
  showsPriority,
} from '@/features/mailbox/utils/dns-provider-guides';
import { ownDNSRecords } from '@/test/fixtures/mail-setup';

const [, mx, dkim] = ownDNSRecords();

describe('what each DNS host wants', () => {
  it('leaves the host empty at Huawei Cloud and puts the MX priority in the value', () => {
    const huawei = dnsProviderGuide('huawei_cloud');
    expect(providerHost(mx!, huawei)).toBe('');
    expect(providerValue(mx!, huawei)).toBe('10 inbound-smtp.eu-west-1.amazonaws.com');
    expect(showsPriority(mx!, huawei)).toBe(false);
    // Names below the domain keep their own host, and values without a priority stay as they are.
    expect(providerHost(dkim!, huawei)).toBe('a1._domainkey');
    expect(providerValue(dkim!, huawei)).toBe('a1.dkim.amazonses.com');
  });

  it('keeps @ and a priority field at DNSPod, and tells to pick the default line', () => {
    const dnspod = dnsProviderGuide('tencent_dnspod');
    expect(providerHost(mx!, dnspod)).toBe('@');
    expect(providerValue(mx!, dnspod)).toBe('inbound-smtp.eu-west-1.amazonaws.com');
    expect(showsPriority(mx!, dnspod)).toBe(true);
    expect(dnspod.tips).toContain('defaultLine');
    expect(dnspod.docsUrl).toMatch(/^https:\/\/docs\.dnspod\.cn\//u);
  });

  it('tells Cloudflare users to turn the proxy off on CNAME records', () => {
    expect(dnsProviderGuide('cloudflare').tips).toContain('cnameDnsOnly');
  });

  it('falls back to the generic guide for an unknown or missing host', () => {
    for (const key of [undefined, null, '', 'route53', 'other', 'toString']) {
      const guide = dnsProviderGuide(key);
      expect(guide.key).toBe('other');
      expect(guide.tips).toEqual(['rootMaybeBlank']);
      expect(guide.docsUrl).toBeNull();
      expect(isKnownDnsProvider(key)).toBe(false);
    }
    expect(isKnownDnsProvider('alibaba_cloud')).toBe(true);
  });

  it('writes the handoff text the way the chosen host wants it', () => {
    const huawei = dnsProviderGuide('huawei_cloud');
    const text = recordsHandoff([mx!], {
      intro: 'Please add these.',
      type: 'Type',
      host: 'Host',
      value: 'Value',
      priority: 'Priority',
      current: 'Now',
      changeTo: 'Change to',
      editNote: 'Edit it.',
      hostNote: 'The DNS is at Huawei Cloud.',
      contact: '',
      blank: '(leave empty)',
      hostFor: record => providerHost(record, huawei),
      valueFor: record => providerValue(record, huawei),
      priorityFor: record => showsPriority(record, huawei),
    });
    expect(text).toContain(
      '1. Type: MX\n   Host: (leave empty)\n   Value: 10 inbound-smtp.eu-west-1.amazonaws.com\n'
    );
    expect(text).not.toContain('Priority:');
    expect(text).toContain('The DNS is at Huawei Cloud.');
  });
});
