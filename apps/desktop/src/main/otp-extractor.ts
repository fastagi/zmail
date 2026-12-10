import type { CachedMailMessage, CopySecretRequest, CopySecretResult } from '../shared/ipc-channels.ts';

export interface ExtractedVerificationCode {
  code: string;
  kind: 'otp' | 'magic_link';
}

export interface UnreadOtpSummary {
  messageId: number;
  accountId: string;
  from: string;
  subject: string;
  code: string;
  maskedCode: string;
  createdAt: string;
}

export interface ClipboardAdapter {
  readText(): string | Promise<string>;
  writeText(text: string): void | Promise<void>;
}

const OTP_CONTEXT_RE =
  /\u9a8c\u8bc1\u7801|\u6821\u9a8c\u7801|\u52a8\u6001\u7801|\u5b89\u5168\u7801|\u767b\u5f55\u7801|\u786e\u8ba4\u7801|\u4e00\u6b21\u6027\u5bc6\u7801|\u52a8\u6001\u5bc6\u7801|\u53cc\u91cd\u9a8c\u8bc1|\u4e24\u6b65\u9a8c\u8bc1|\u8eab\u4efd\u9a8c\u8bc1|verification\s*code|security\s*code|login\s*code|sign[-\s]?in\s*code|one[-\s]?time\s*(?:password|code|passcode)|passcode|auth(?:entication)?\s*code|confirmation\s*code|2fa\s*code|\botp\b|\btotp\b/i;

const DIRECT_OTP_CUE_RE =
  /(?:\u9a8c\u8bc1\u7801|\u6821\u9a8c\u7801|\u52a8\u6001\u7801|\u5b89\u5168\u7801|\u767b\u5f55\u7801|\u786e\u8ba4\u7801|verification\s*code|security\s*code|login\s*code|sign[-\s]?in\s*code|one[-\s]?time\s*(?:password|code)|passcode|auth(?:entication)?\s*code|\botp\b)\s*(?:\u662f|\u4e3a|is|:|\uff1a|-)?\s*(?:[A-Z]-)?(\d{4,8})(?![0-9A-Za-z])/gi;

const MAGIC_LINK_CONTEXT_RE =
  /magic\s*link|sign[-\s]?in\s*link|login\s*link|verify\s*your\s*email|confirm\s*your\s*email|\u70b9\u51fb(?:\u4e0b\u65b9)?\u94fe\u63a5(?:\u767b\u5f55|\u9a8c\u8bc1)|\u767b\u5f55\u94fe\u63a5|\u9a8c\u8bc1\u94fe\u63a5/i;

function isLikelyCalendarYear(digits: string): boolean {
  if (digits.length !== 4) return false;
  const num = Number(digits);
  return num >= 1990 && num <= 2039;
}

function scrubFalsePositiveNumericNoise(input: string): string {
  return input
    .replace(/https?:\/\/[^\s<>"')]+/gi, ' ')
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, ' ')
    .replace(/(?:localhost|127\.0\.0\.1|[a-z0-9-]+\.[a-z]{2,}):\d{2,5}/gi, ' ')
    .replace(/\bport\s*:?\s*\d{2,5}\b/gi, ' ')
    .replace(/(?:USD|CNY|RMB|EUR|GBP|\$|¥|€|£)\s*\d[\d,]*(?:\.\d+)?/gi, ' ')
    .replace(/\d[\d,]*(?:\.\d+)?\s*(?:USD|CNY|RMB|EUR|GBP|\u5143|\u7f8e\u5143|GB|MB|KB|%)/gi, ' ')
    .replace(/\b(?:19|20)\d{2}[-/.\u5e74]\d{1,2}(?:[-/.\u6708]\d{1,2}\u65e5?)?/g, ' ')
    .replace(/(?:19|20)\d{2}\s*(?:\u5e74|\u7248|\u5e74\u5ea6)/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/(?:invoice|order|ticket|issue|pr)\s*#?[a-z0-9-]*/gi, ' ')
    .replace(/#[a-z0-9-]*\d{3,}/gi, ' ');
}

/**
 * Pure, strictly on-device extractor for 4–8 digit OTP codes and sign-in magic links.
 * Rejects false positives such as calendar years (e.g. 2026), URLs, ports, and currency amounts.
 */
export function extractVerificationCode(
  subject: string,
  bodyText: string
): ExtractedVerificationCode | null {
  const combined = `${subject}\n${bodyText}`;
  const scrubbed = scrubFalsePositiveNumericNoise(combined);

  DIRECT_OTP_CUE_RE.lastIndex = 0;
  let cueMatch: RegExpExecArray | null;
  while ((cueMatch = DIRECT_OTP_CUE_RE.exec(scrubbed)) !== null) {
    const candidate = cueMatch[1] ?? '';
    if (candidate && !isLikelyCalendarYear(candidate)) {
      return { code: candidate, kind: 'otp' };
    }
  }

  if (OTP_CONTEXT_RE.test(scrubbed)) {
    const candidateRe = /(?<![0-9A-Za-z])(?:[A-Z]-)?(\d{4,8})(?![0-9A-Za-z])/g;
    let best: { code: string; score: number } | null = null;
    let match: RegExpExecArray | null;
    while ((match = candidateRe.exec(scrubbed)) !== null) {
      const digits = match[1] ?? '';
      if (!digits || isLikelyCalendarYear(digits)) continue;
      let score = digits.length === 6 ? 10 : digits.length === 8 ? 7 : 5;
      if (match.index < subject.length + 4) score += 6;
      const nearbyWindow = scrubbed.slice(Math.max(0, match.index - 28), match.index + digits.length + 20);
      if (OTP_CONTEXT_RE.test(nearbyWindow)) score += 8;
      if (!best || score > best.score) {
        best = { code: digits, score };
      }
    }
    if (best) {
      return { code: best.code, kind: 'otp' };
    }
  }

  if (MAGIC_LINK_CONTEXT_RE.test(combined)) {
    const urls = combined.match(/https:\/\/[^\s<>"')]+/gi) ?? [];
    const actionUrl = urls.find((url) => !/unsubscribe|privacy|terms/i.test(url));
    if (actionUrl) {
      return { code: actionUrl, kind: 'magic_link' };
    }
  }

  return null;
}

export function maskVerificationCode(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return '••••';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return `${parsed.origin}/•••`;
    } catch {
      return 'https://•••';
    }
  }
  if (trimmed.length <= 4) {
    return `${trimmed[0] ?? '•'}••${trimmed.at(-1) ?? '•'}`;
  }
  return `${trimmed.slice(0, 2)}${'•'.repeat(trimmed.length - 4)}${trimmed.slice(-2)}`;
}

export function findLatestUnreadOtp(messages: readonly CachedMailMessage[]): UnreadOtpSummary | null {
  const unread = messages
    .filter((m) => !m.read && m.placement === 'default')
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id);

  for (const msg of unread) {
    const hit = extractVerificationCode(msg.subject, `${msg.snippet}\n${msg.bodyText}`);
    if (hit && hit.kind === 'otp') {
      return {
        messageId: msg.id,
        accountId: msg.accountId,
        from: msg.from,
        subject: msg.subject,
        code: hit.code,
        maskedCode: maskVerificationCode(hit.code),
        createdAt: msg.createdAt,
      };
    }
  }
  return null;
}

export const DEFAULT_SECRET_CLEAR_MS = 30_000;

export function createSecretClipboardGuard(
  clipboard: ClipboardAdapter,
  scheduleFn: (cb: () => void, ms: number) => ReturnType<typeof setTimeout> = setTimeout,
  clearFn: (timer: ReturnType<typeof setTimeout>) => void = clearTimeout
) {
  let activeTimer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;

  const safeWrite = (text: string): void => {
    const result = clipboard.writeText(text);
    if (result && typeof result.then === 'function') {
      void result.catch(() => {});
    }
  };

  return {
    copySecret(req: CopySecretRequest): CopySecretResult {
      const secret = req.text;
      const clearAfterMs = Math.max(1000, req.clearAfterMs ?? DEFAULT_SECRET_CLEAR_MS);
      if (!secret) {
        return { copied: false, clearAfterMs: 0 };
      }
      generation += 1;
      const token = generation;
      if (activeTimer) {
        clearFn(activeTimer);
        activeTimer = null;
      }
      safeWrite(secret);
      activeTimer = scheduleFn(() => {
        activeTimer = null;
        if (token !== generation) {
          return;
        }
        const current = clipboard.readText();
        if (typeof current === 'string') {
          if (current === secret) {
            safeWrite('');
          }
          return;
        }
        void current
          .then((value) => {
            if (token === generation && value === secret) {
              safeWrite('');
            }
          })
          .catch(() => {});
      }, clearAfterMs);
      return { copied: true, clearAfterMs };
    },
    dispose(): void {
      generation += 1;
      if (activeTimer) {
        clearFn(activeTimer);
        activeTimer = null;
      }
    },
  };
}
