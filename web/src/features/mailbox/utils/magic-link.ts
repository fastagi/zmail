/** A detected sign-in / verification magic link extracted from an email body. */
export interface MagicLoginLink {
  url: string;
  label: string;
  host: string;
}

const PLAIN_URL_RE = /https?:\/\/[^\s<>()"'\]]+/giu;

const REDACTED_RE =
  /(\[?\s*(?:redacted|masked)\s*\]?|%5b(?:redacted|masked)%5d|\*{3,}|•{3,}|●{3,})/iu;

const EXCLUDED_TEXT_RE =
  /\b(unsubscribe|opt[-_\s]?out|support|help\s*center|helpdesk|privacy|terms(?:\s+of\s+(?:service|use))?|legal|cookie\s*policy|email\s*preferences|manage\s*preferences)\b|退订|取消订阅|隐私|条款|客服|帮助中心/iu;

const EXCLUDED_HOST_OR_PATH_RE =
  /(?:^|[./_-])(unsubscribe|opt[-_]?out|support|privacy|terms|legal|preferences|helpcenter|helpdesk)(?:$|[./_-])/iu;

const EXCLUDED_QUERY_RE = /[?&](?:action|type|cmd)=unsubscribe\b|\bunsubscribe=true\b/iu;

const STRONG_AUTH_LABEL_RE =
  /\b(sign\s*[- ]?in|log\s*[- ]?in|magic\s*link|one[- ]time\s*link)\b|立即登录|点击登录|快捷登录|登录/iu;

const SECONDARY_AUTH_LABEL_RE =
  /\b(verify|confirm|authenticate|activate\s+your\s+account)\b|验证|确认邮箱|激活账号/iu;

const AUTH_URL_PATH_RE =
  /\/(?:magic(?:[-_][a-z0-9]+)?|login|log-in|signin|sign-in|auth|verify(?:[-_][a-z0-9]+)?|confirm(?:[-_][a-z0-9]+)?|sso|oauth|callback|activate)(?:\/|$)/iu;

const AUTH_URL_QUERY_RE = /[?&](?:[a-z0-9_-]*_)?token=[^&\s]+/iu;

const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

const NON_RENDERED_TAGS = new Set([
  'embed',
  'head',
  'iframe',
  'math',
  'noembed',
  'noframes',
  'noscript',
  'object',
  'script',
  'style',
  'svg',
  'template',
  'textarea',
  'title',
  'xmp',
]);

function stripCssComments(style: string): string {
  let out = '';
  for (let i = 0; i < style.length; ) {
    if (style[i] === '/' && style[i + 1] === '*') {
      const end = style.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 2;
      continue;
    }
    out += style[i];
    i += 1;
  }
  return out;
}

function parseInlineStyle(styleAttr: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!styleAttr) return map;
  const cleaned = stripCssComments(styleAttr);
  for (const part of cleaned.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const val = part
      .slice(colon + 1)
      .replace(/!\s*important\s*$/iu, '')
      .trim()
      .toLowerCase();
    if (key && val) {
      map.set(key, val);
    }
  }
  return map;
}

function isZeroCssLength(value: string | undefined): boolean {
  if (!value) return false;
  return /^(?:0+(?:\.0+)?|\.\s*0+)(?:[a-z%]+)?$/iu.test(value.trim());
}

function isZeroOpacity(value: string | undefined): boolean {
  if (!value) return false;
  const num = Number.parseFloat(value);
  return Number.isFinite(num) && num <= 0;
}

function isElementDirectlyHidden(el: Element, styles: Map<string, string>): boolean {
  if (NON_RENDERED_TAGS.has(el.tagName.toLowerCase())) return true;
  if (el.hasAttribute('hidden')) return true;
  if (el.getAttribute('aria-hidden')?.trim().toLowerCase() === 'true') return true;

  if (styles.get('display') === 'none') return true;
  const visibility = styles.get('visibility');
  if (visibility === 'hidden' || visibility === 'collapse') return true;
  if (isZeroOpacity(styles.get('opacity'))) return true;
  if (styles.get('mso-hide') === 'all') return true;

  const clip = styles.get('clip');
  if (clip && /^rect\(\s*0(?:[a-z%]+)?[\s,]+0(?:[a-z%]+)?[\s,]+0(?:[a-z%]+)?[\s,]+0(?:[a-z%]+)?\s*\)$/iu.test(clip)) {
    return true;
  }
  const clipPath = styles.get('clip-path');
  if (clipPath && /inset\(\s*(?:50%|100%)/iu.test(clipPath)) return true;

  if (styles.get('overflow') === 'hidden' || styles.get('overflow-y') === 'hidden') {
    if (
      isZeroCssLength(styles.get('max-height')) ||
      isZeroCssLength(styles.get('height')) ||
      isZeroCssLength(styles.get('width'))
    ) {
      return true;
    }
  }
  return false;
}

function isHiddenInTree(el: Element, root: Node): boolean {
  let effectiveFontSize: string | undefined;
  let current: Element | null = el;
  while (current && current !== root) {
    const styles = parseInlineStyle(current.getAttribute('style'));
    if (isElementDirectlyHidden(current, styles)) return true;
    if (effectiveFontSize === undefined && styles.has('font-size')) {
      effectiveFontSize = styles.get('font-size');
    }
    const parent: Node | null = current.parentNode;
    current = parent && parent.nodeType === 1 ? (parent as Element) : null;
  }
  return isZeroCssLength(effectiveFontSize);
}

function collectVisibleText(node: Node, inheritedZeroFont: boolean): string {
  if (node.nodeType === 3) {
    return inheritedZeroFont ? '' : (node.textContent ?? '');
  }
  if (node.nodeType !== 1) {
    return '';
  }
  const el = node as Element;
  const styles = parseInlineStyle(el.getAttribute('style'));
  if (isElementDirectlyHidden(el, styles)) return '';
  const fontSize = styles.get('font-size');
  const zeroFont = fontSize !== undefined ? isZeroCssLength(fontSize) : inheritedZeroFont;

  if (el.tagName.toLowerCase() === 'img') {
    return zeroFont ? '' : (el.getAttribute('alt') ?? '');
  }
  let out = '';
  for (const child of Array.from(el.childNodes)) {
    const chunk = collectVisibleText(child, zeroFont);
    if (chunk) {
      out += (out ? ' ' : '') + chunk;
    }
  }
  return out;
}

function extractVisibleAnchorText(anchor: Element): string {
  const parts: string[] = [];
  for (const child of Array.from(anchor.childNodes)) {
    const chunk = collectVisibleText(child, false);
    if (chunk) parts.push(chunk);
  }
  return parts.join(' ').replace(/\s+/gu, ' ').trim();
}

function parseInertHtmlRoot(html: string): { root: Node; anchors: Element[] } | null {
  if (typeof document !== 'undefined' && typeof document.implementation?.createHTMLDocument === 'function') {
    try {
      const inertDoc = document.implementation.createHTMLDocument('');
      const template = inertDoc.createElement('template');
      template.innerHTML = html;
      return {
        root: template.content,
        anchors: Array.from(template.content.querySelectorAll('a[href]')),
      };
    } catch {
      return null;
    }
  }
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      if (!doc.body) return null;
      return {
        root: doc.body,
        anchors: Array.from(doc.body.querySelectorAll('a[href]')),
      };
    } catch {
      return null;
    }
  }
  return null;
}

function parseSafeAuthUrl(rawUrl: string): { url: string; host: string; parsed: URL } | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || REDACTED_RE.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();
  if (protocol === 'http:') {
    if (!LOCALHOST_HOSTS.has(hostname)) return null;
  } else if (protocol !== 'https:') {
    return null;
  }

  if (!hostname) return null;
  const host = hostname.replace(/^www\./iu, '');
  return { url: parsed.toString(), host, parsed };
}

function isExcludedLink(parsed: URL, label: string): boolean {
  if (label && EXCLUDED_TEXT_RE.test(label)) return true;
  if (EXCLUDED_HOST_OR_PATH_RE.test(parsed.hostname)) return true;
  if (EXCLUDED_HOST_OR_PATH_RE.test(parsed.pathname)) return true;
  if (parsed.search && EXCLUDED_QUERY_RE.test(parsed.search)) return true;
  return false;
}

function hasAuthUrlSignal(parsed: URL): boolean {
  if (AUTH_URL_PATH_RE.test(parsed.pathname)) return true;
  if (parsed.search && AUTH_URL_QUERY_RE.test(parsed.search)) return true;
  if (parsed.hash && AUTH_URL_QUERY_RE.test(`?${parsed.hash.slice(1)}`)) return true;
  return false;
}

function scoreCandidate(parsed: URL, label: string): number {
  const urlMatch = hasAuthUrlSignal(parsed);
  const strongLabel = Boolean(label) && STRONG_AUTH_LABEL_RE.test(label);
  const secondaryLabel = Boolean(label) && SECONDARY_AUTH_LABEL_RE.test(label);

  if (urlMatch && (strongLabel || secondaryLabel)) return 3;
  if (strongLabel || urlMatch) return 2;
  if (secondaryLabel) return 1;
  return 0;
}

function extractFromHtml(html: string): MagicLoginLink | null {
  const parsedDom = parseInertHtmlRoot(html);
  if (!parsedDom) return null;

  let best: (MagicLoginLink & { score: number }) | null = null;
  for (const anchor of parsedDom.anchors) {
    if (isHiddenInTree(anchor, parsedDom.root)) continue;

    const rawHref = anchor.getAttribute('href') ?? '';
    const parsedResult = parseSafeAuthUrl(rawHref);
    if (!parsedResult) continue;

    const label = extractVisibleAnchorText(anchor);
    if (!label) continue;
    if (isExcludedLink(parsedResult.parsed, label)) continue;

    const score = scoreCandidate(parsedResult.parsed, label);
    if (score === 0) continue;

    if (!best || score > best.score) {
      best = {
        url: parsedResult.url,
        label,
        host: parsedResult.host,
        score,
      };
    }
  }

  return best ? { url: best.url, label: best.label, host: best.host } : null;
}

function extractFromPlainText(text: string): MagicLoginLink | null {
  let best: (MagicLoginLink & { score: number }) | null = null;
  PLAIN_URL_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = PLAIN_URL_RE.exec(text)) !== null) {
    const raw = match[0].replace(/[.,;:!?)}\]>'"]+$/u, '');
    const parsedResult = parseSafeAuthUrl(raw);
    if (!parsedResult) continue;

    const contextStart = Math.max(0, match.index - 100);
    const preceding = text.slice(contextStart, match.index);
    const lineStart = preceding.lastIndexOf('\n');
    const nearbyLine = preceding.slice(lineStart + 1).trim();
    const prevChunk = preceding.slice(Math.max(0, preceding.length - 80)).trim();

    if (isExcludedLink(parsedResult.parsed, nearbyLine)) continue;

    const urlMatch = hasAuthUrlSignal(parsedResult.parsed);
    const contextMatch =
      STRONG_AUTH_LABEL_RE.test(prevChunk) || SECONDARY_AUTH_LABEL_RE.test(prevChunk);

    let score = 0;
    if (urlMatch && contextMatch) score = 3;
    else if (urlMatch) score = 2;
    else if (STRONG_AUTH_LABEL_RE.test(nearbyLine)) score = 1;

    if (score === 0) continue;

    if (!best || score > best.score) {
      best = {
        url: parsedResult.url,
        label: parsedResult.host,
        host: parsedResult.host,
        score,
      };
    }
  }

  return best ? { url: best.url, label: best.label, host: best.host } : null;
}

/**
 * Extracts a sign-in / magic login link from an email's HTML or plain-text body.
 * Returns null for ordinary newsletters, non-auth links, hidden/commented markup,
 * or masked/redacted placeholders.
 */
export function extractMagicLoginLink(
  html?: string | null,
  text?: string | null
): MagicLoginLink | null {
  if (html) {
    const fromHtml = extractFromHtml(html);
    if (fromHtml) return fromHtml;
  }
  if (text) {
    return extractFromPlainText(text);
  }
  return null;
}
