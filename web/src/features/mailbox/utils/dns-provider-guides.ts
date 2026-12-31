import type { MailDomainRecord } from '@/features/mailbox/types';

import { recordHost } from './dns-handoff';

/** The DNS hosts the API can recognize from a domain's name servers, plus everyone else. */
export const DNS_PROVIDERS = [
  'alibaba_cloud',
  'tencent_dnspod',
  'huawei_cloud',
  'west_cn',
  'cloudflare',
  'godaddy',
  'namecheap',
  'other',
] as const;

export type DnsProviderKey = (typeof DNS_PROVIDERS)[number];

/** Something a person gets wrong at this host unless told. */
export type DnsProviderTip =
  | 'defaultLine'
  | 'rootBlank'
  | 'priorityInValue'
  | 'cnameDnsOnly'
  | 'subnameOnly'
  | 'rootMaybeBlank'
  | 'followConsole';

export interface DnsProviderGuide {
  key: DnsProviderKey;
  /** What the console wants for the domain itself: `@`, or nothing at all. */
  rootHost: '@' | '';
  /** The console has no priority field: the MX value starts with it, as in `10 mx.example.com`. */
  priorityInValue: boolean;
  tips: readonly DnsProviderTip[];
  /** The host's own page on adding mail records; none for the generic guide. */
  docsUrl: string | null;
}

const GUIDES: Record<DnsProviderKey, DnsProviderGuide> = {
  alibaba_cloud: {
    key: 'alibaba_cloud',
    rootHost: '@',
    priorityInValue: false,
    tips: ['defaultLine'],
    docsUrl: 'https://help.aliyun.com/zh/dns/pubz-add-mailbox-resolution',
  },
  tencent_dnspod: {
    key: 'tencent_dnspod',
    rootHost: '@',
    priorityInValue: false,
    tips: ['defaultLine'],
    docsUrl: 'https://docs.dnspod.cn/dns/help-mx/',
  },
  huawei_cloud: {
    key: 'huawei_cloud',
    rootHost: '',
    priorityInValue: true,
    tips: ['rootBlank', 'priorityInValue'],
    docsUrl: 'https://support.huaweicloud.com/usermanual-dns/dns_usermanual_06013.html',
  },
  west_cn: {
    key: 'west_cn',
    rootHost: '@',
    priorityInValue: false,
    tips: ['followConsole'],
    docsUrl: 'https://www.west.cn/docs/60366.html',
  },
  cloudflare: {
    key: 'cloudflare',
    rootHost: '@',
    priorityInValue: false,
    tips: ['cnameDnsOnly'],
    docsUrl: 'https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/',
  },
  godaddy: {
    key: 'godaddy',
    rootHost: '@',
    priorityInValue: false,
    tips: ['subnameOnly'],
    docsUrl: 'https://www.godaddy.com/help/manage-dns-records-680',
  },
  namecheap: {
    key: 'namecheap',
    rootHost: '@',
    priorityInValue: false,
    tips: ['subnameOnly'],
    docsUrl:
      'https://www.namecheap.com/support/knowledgebase/article.aspx/434/2237/how-do-i-set-up-host-records-for-a-domain/',
  },
  other: {
    key: 'other',
    rootHost: '@',
    priorityInValue: false,
    tips: ['rootMaybeBlank'],
    docsUrl: null,
  },
};

/** The guide for what the API detected; an unknown or missing value gets the generic one. */
export function dnsProviderGuide(key: string | null | undefined): DnsProviderGuide {
  return key && Object.hasOwn(GUIDES, key) ? GUIDES[key as DnsProviderKey] : GUIDES.other;
}

/** True when the API named a host this app has a guide for. */
export const isKnownDnsProvider = (key: string | null | undefined): key is DnsProviderKey =>
  !!key && key !== 'other' && Object.hasOwn(GUIDES, key);

/** The name to type at this host; empty means the field stays blank. */
export function providerHost(record: MailDomainRecord, guide: DnsProviderGuide): string {
  const host = recordHost(record);
  return host === '@' ? guide.rootHost : host;
}

/** The value to type at this host: with the priority in front where the console has no field. */
export function providerValue(record: MailDomainRecord, guide: DnsProviderGuide): string {
  return guide.priorityInValue && record.priority !== undefined
    ? `${record.priority} ${record.content}`
    : record.content;
}

/** Whether the priority needs a field of its own at this host. */
export const showsPriority = (record: MailDomainRecord, guide: DnsProviderGuide) =>
  record.priority !== undefined && !guide.priorityInValue;
