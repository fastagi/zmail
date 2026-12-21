/** Mail services recognized by the end of their MX host names; the names shown are translated. */
const services = [
  { key: 'google', suffixes: ['google.com', 'googlemail.com'] },
  { key: 'microsoft', suffixes: ['mail.protection.outlook.com', 'mx.microsoft'] },
  { key: 'tencent', suffixes: ['qq.com'] },
  { key: 'alibaba', suffixes: ['mxhichina.com', 'aliyun.com'] },
  { key: 'netease', suffixes: ['netease.com', '163.com'] },
  { key: 'feishu', suffixes: ['feishu.cn', 'larksuite.com'] },
  { key: 'zoho', suffixes: ['zoho.com', 'zoho.eu', 'zoho.in', 'zoho.com.cn'] },
  { key: 'fastmail', suffixes: ['messagingengine.com'] },
  { key: 'proton', suffixes: ['protonmail.ch'] },
  { key: 'icloud', suffixes: ['mail.icloud.com'] },
  { key: 'godaddy', suffixes: ['secureserver.net'] },
  { key: 'namecheap', suffixes: ['privateemail.com'] },
] as const;

export type MxService = (typeof services)[number]['key'];

/** The service behind a domain's MX hosts, or null when none of them is known. */
export function mxService(hosts: readonly string[]): MxService | null {
  for (const raw of hosts) {
    const host = raw.trim().toLowerCase().replace(/\.$/u, '');
    const match = services.find(service =>
      service.suffixes.some(suffix => host === suffix || host.endsWith(`.${suffix}`))
    );
    if (match) return match.key;
  }
  return null;
}
