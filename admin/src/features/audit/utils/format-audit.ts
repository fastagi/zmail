import type { AuditEntry } from '@/features/audit/types';

export type AuditStatusTone = 'success' | 'warning' | 'danger' | 'neutral';

const isZh = (locale: string) => locale.toLowerCase().startsWith('zh');

/** Converts snake_case, kebab-case, or dot.case identifiers into readable words. */
export function humanizeToken(raw: string): string {
  const cleaned = raw.trim().replace(/[._/-]+/g, ' ').replace(/\s+/g, ' ');
  return cleaned ? cleaned[0]!.toUpperCase() + cleaned.slice(1) : '';
}

// Tuple: [regex tested against `${action} ${resource} ${path}`, zh-Hans title, en-US title]
const ACTION_RULES: readonly (readonly [RegExp, string, string])[] = [
  [/auth\/login|\blogin\b/, '\u7528\u6237\u767b\u5f55', 'User login'],
  [/auth\/logout|\blogout\b/, '\u9000\u51fa\u767b\u5f55', 'User logout'],
  [/auth\/register|\bregister\b/, '\u7528\u6237\u6ce8\u518c', 'User registration'],
  [/auth\/refresh|\brefresh\b/, '\u5237\u65b0\u767b\u5f55\u4f1a\u8bdd', 'Refresh auth session'],
  [/password/, '\u4fee\u6539\u8d26\u53f7\u5bc6\u7801', 'Change password'],
  [/grant.*operator|operator.*grant/, '\u6388\u4e88\u5e73\u53f0\u7ba1\u7406\u5458\u6743\u9650', 'Grant platform operator access'],
  [/revoke.*operator|operator.*revoke/, '\u64a4\u9500\u5e73\u53f0\u7ba1\u7406\u5458\u6743\u9650', 'Revoke platform operator access'],
  [/disable.*user|user.*disable/, '\u505c\u7528\u7528\u6237\u8d26\u53f7', 'Disable user account'],
  [/enable.*user|user.*enable/, '\u542f\u7528\u7528\u6237\u8d26\u53f7', 'Enable user account'],
  [/invit/, '\u9080\u8bf7\u7ec4\u7ec7\u6210\u5458', 'Invite organization member'],
  [/suspend.*org|org.*suspend/, '\u6682\u505c\u7ec4\u7ec7\u670d\u52a1', 'Suspend organization'],
  [/resume.*org|org.*resume/, '\u6062\u590d\u7ec4\u7ec7\u670d\u52a1', 'Resume organization'],
  [/quota.*org|org.*quota/, '\u8c03\u6574\u7ec4\u7ec7\u53d1\u9001\u914d\u989d', 'Update organization quota'],
  [
    /set[-_]outbound[-_]provider|outbound[-_]provider/,
    '\u4fee\u6539\u7ec4\u7ec7\u53d1\u4fe1\u901a\u9053\u7b56\u7565',
    'Update organization outbound provider',
  ],
  [/external[-_]mail/, '\u5916\u90e8\u90ae\u7bb1\u540c\u6b65\u914d\u7f6e', 'External mail sync configuration'],
  [/mailbox/, '\u90ae\u7bb1\u914d\u7f6e\u53d8\u66f4', 'Mailbox configuration'],
  [/broadcast/, '\u90ae\u4ef6\u7fa4\u53d1', 'Email broadcast'],
  [/transactional|\bemails?\b|email\.send/, '\u53d1\u9001\u4e8b\u52a1\u90ae\u4ef6', 'Send transactional email'],
  [/domain/, '\u57df\u540d\u4e0e DNS \u914d\u7f6e', 'Domain & DNS configuration'],
  [/api[-_]key/, 'API \u5bc6\u94a5\u7ba1\u7406', 'API key management'],
  [/contact/, '\u8054\u7cfb\u4eba\u7ba1\u7406', 'Contacts management'],
  [/replay.*webhook|webhook.*replay/, '\u91cd\u653e Webhook \u6d88\u606f', 'Replay webhook delivery'],
  [/webhook/, 'Webhook \u914d\u7f6e\u53d8\u66f4', 'Webhook configuration'],
  [/template/, '\u90ae\u4ef6\u6a21\u677f\u7ba1\u7406', 'Email template management'],
  [/suppression/, '\u6291\u5236\u540d\u5355\u53d8\u66f4', 'Suppression list update'],
  [/setting/, '\u5e94\u7528\u8bbe\u7f6e\u53d8\u66f4', 'App setting update'],
  [/organization/, '\u7ec4\u7ec7\u914d\u7f6e\u53d8\u66f4', 'Organization update'],
  [/\busers?\b/, '\u7528\u6237\u8d26\u53f7\u53d8\u66f4', 'User account update'],
];

export function formatAuditTitle(
  entry: Pick<AuditEntry, 'action' | 'resource' | 'method' | 'path'>,
  locale: string,
): string {
  const haystack = `${entry.action} ${entry.resource} ${entry.path}`.toLowerCase();
  const zh = isZh(locale);
  for (const [pattern, zhTitle, enTitle] of ACTION_RULES) {
    if (pattern.test(haystack)) {
      return zh ? zhTitle : enTitle;
    }
  }
  const action = humanizeToken(entry.action);
  const resource = humanizeToken(entry.resource);
  if (action && resource && action.toLowerCase() !== resource.toLowerCase()) {
    return `${action} · ${resource}`;
  }
  return action || resource || entry.action;
}

const HTTP_STATUS_MEANINGS: Record<number, readonly [string, string]> = {
  400: ['\u53c2\u6570\u9519\u8bef', 'Bad Request'],
  401: ['\u672a\u6388\u6743', 'Unauthorized'],
  403: ['\u65e0\u6743\u9650', 'Forbidden'],
  404: ['\u672a\u627e\u5230', 'Not Found'],
  409: ['\u51b2\u7a81', 'Conflict'],
  413: ['\u8bf7\u6c42\u8fc7\u5927', 'Payload Too Large'],
  422: ['\u6821\u9a8c\u5931\u8d25', 'Unprocessable'],
  429: ['\u9650\u6d41', 'Rate Limited'],
  500: ['\u5f02\u5e38', 'Server Error'],
  502: ['\u7f51\u5173\u9519\u8bef', 'Bad Gateway'],
  503: ['\u670d\u52a1\u4e0d\u53ef\u7528', 'Unavailable'],
  504: ['\u7f51\u5173\u8d85\u65f6', 'Timeout'],
};

export function formatHttpStatus(
  statusCode: number,
  locale: string,
): { label: string; tone: AuditStatusTone } {
  const tone: AuditStatusTone =
    statusCode >= 500
      ? 'danger'
      : statusCode >= 400
        ? 'warning'
        : statusCode >= 200 && statusCode < 300
          ? 'success'
          : 'neutral';
  const zh = isZh(locale);
  const meaning = HTTP_STATUS_MEANINGS[statusCode];
  if (meaning) {
    return { label: `${statusCode} ${zh ? meaning[0] : meaning[1]}`, tone };
  }
  if (statusCode >= 500) {
    return { label: `${statusCode} ${zh ? '\u670d\u52a1\u5f02\u5e38' : 'Server Error'}`, tone };
  }
  if (statusCode >= 400) {
    return { label: `${statusCode} ${zh ? '\u8bf7\u6c42\u5f02\u5e38' : 'Client Error'}`, tone };
  }
  return { label: String(statusCode), tone };
}

export function isAuditServerError(entry: Pick<AuditEntry, 'status_code'>): boolean {
  return entry.status_code >= 500;
}

export function isAuditError(entry: Pick<AuditEntry, 'status_code' | 'result'>): boolean {
  return entry.status_code >= 400 || entry.result === 'failure' || entry.result === 'error';
}

const METHOD_CLASSES: Record<string, string> = {
  POST: 'border-blue-500/25 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  PUT: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  PATCH: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  DELETE: 'border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300',
  CLI: 'border-purple-500/25 bg-purple-500/10 text-purple-700 dark:text-purple-300',
};

export function methodBadgeClass(method: string): string {
  return METHOD_CLASSES[method.toUpperCase()] ?? 'border-border bg-muted text-muted-foreground';
}

export function formatRelativeTime(
  isoString: string,
  locale: string,
  now: Date = new Date(),
): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  const diff = Math.floor((now.getTime() - date.getTime()) / 1000);
  const zh = isZh(locale);
  if (diff < 60 && diff >= -30) return zh ? '\u521a\u521a' : 'Just now';
  if (diff < 0) return date.toISOString();
  const units: readonly [number, string, string][] = [
    [31536000, '\u5e74\u524d', 'y ago'],
    [2592000, '\u4e2a\u6708\u524d', 'mo ago'],
    [86400, '\u5929\u524d', 'd ago'],
    [3600, '\u5c0f\u65f6\u524d', 'h ago'],
    [60, '\u5206\u949f\u524d', 'm ago'],
  ];
  for (const [secs, zhUnit, enUnit] of units) {
    if (diff >= secs) {
      const value = Math.floor(diff / secs);
      return zh ? `${value} ${zhUnit}` : `${value}${enUnit}`;
    }
  }
  return zh ? '\u521a\u521a' : 'Just now';
}

export function buildDebugSummary({
  entry,
  title,
  timestamp,
  actor,
  statusLabel,
}: {
  entry: AuditEntry;
  title: string;
  timestamp: string;
  actor: string;
  statusLabel: string;
}): string {
  const target = [entry.target_type, entry.target_id].filter(Boolean).join(' · ') || '-';
  return `Title: ${title}\nTime: ${timestamp} (${entry.created_at})\nStatus: ${statusLabel}\nRequest: ${entry.method} ${entry.path}\nActor: ${actor}\nAction / Resource: ${entry.action} · ${entry.resource}\nTarget: ${target}\nResult: ${entry.result || '-'}\nRequest ID: ${entry.request_id || '-'}`;
}
