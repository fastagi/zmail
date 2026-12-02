const DROP_SUBTREE_TAGS = new Set([
  'applet',
  'area',
  'audio',
  'base',
  'button',
  'canvas',
  'datalist',
  'dialog',
  'embed',
  'form',
  'frame',
  'frameset',
  'head',
  'iframe',
  'input',
  'keygen',
  'link',
  'map',
  'marquee',
  'math',
  'meta',
  'noembed',
  'noframes',
  'noscript',
  'object',
  'optgroup',
  'option',
  'output',
  'param',
  'plaintext',
  'portal',
  'script',
  'select',
  'source',
  'svg',
  'template',
  'textarea',
  'title',
  'track',
  'video',
  'xmp',
]);

const ALLOWED_TAGS = new Set([
  'a',
  'abbr',
  'address',
  'article',
  'aside',
  'b',
  'big',
  'blockquote',
  'br',
  'caption',
  'center',
  'cite',
  'code',
  'col',
  'colgroup',
  'dd',
  'del',
  'div',
  'dl',
  'dt',
  'em',
  'figcaption',
  'figure',
  'font',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'i',
  'img',
  'ins',
  'li',
  'main',
  'mark',
  'nav',
  'ol',
  'p',
  'pre',
  'q',
  's',
  'section',
  'small',
  'span',
  'strike',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'time',
  'tr',
  'u',
  'ul',
  'wbr',
]);

const VOID_TAGS = new Set(['br', 'col', 'hr', 'img', 'wbr']);

const GLOBAL_ATTRS = new Set([
  'align',
  'bgcolor',
  'class',
  'color',
  'dir',
  'height',
  'id',
  'lang',
  'role',
  'title',
  'valign',
  'width',
]);

const TAG_ATTRS: Record<string, ReadonlySet<string>> = {
  a: new Set(['name', 'rel', 'target']),
  col: new Set(['span']),
  colgroup: new Set(['span']),
  font: new Set(['face', 'size']),
  img: new Set(['alt', 'border', 'hspace', 'vspace']),
  li: new Set(['value']),
  ol: new Set(['reversed', 'start', 'type']),
  table: new Set(['border', 'cellpadding', 'cellspacing', 'summary']),
  td: new Set(['colspan', 'headers', 'nowrap', 'rowspan', 'scope']),
  th: new Set(['colspan', 'headers', 'nowrap', 'rowspan', 'scope']),
  time: new Set(['datetime']),
  tr: new Set(['nowrap']),
};

const ALLOWED_DATA_IMAGE_PREFIXES = [
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/jpg;base64,',
  'data:image/gif;base64,',
  'data:image/webp;base64,',
];

const UNSAFE_CSS_TOKENS = [
  '@import',
  '@charset',
  'url(',
  'expression(',
  '-moz-binding',
  'behavior',
  'javascript:',
  'vbscript:',
  'data:',
];

function escapeHtmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function escapeHtmlAttr(value: string): string {
  return escapeHtmlText(value).replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function isSafeHref(raw: string): boolean {
  if (hasControlChar(raw)) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.host !== '';
    }
    return parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function isSafeImgSrc(raw: string): boolean {
  if (hasControlChar(raw)) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (ALLOWED_DATA_IMAGE_PREFIXES.some(prefix => lower.startsWith(prefix))) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.host !== '';
    }
    return parsed.protocol === 'cid:';
  } catch {
    return false;
  }
}

function stripCssComments(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; ) {
    if (input[i] === '/' && input[i + 1] === '*') {
      const end = input.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 2;
      continue;
    }
    out += input[i];
    i += 1;
  }
  return out;
}

function hasUnsafeCss(value: string): boolean {
  if (/[\\<>"]/u.test(value)) return true;
  const lower = value.toLowerCase();
  return UNSAFE_CSS_TOKENS.some(token => lower.includes(token));
}

function sanitizeStyleBlock(raw: string): string {
  const cleaned = stripCssComments(raw).trim();
  if (!cleaned || /[\\<>]/u.test(cleaned)) return '';
  const lower = cleaned.toLowerCase();
  if (UNSAFE_CSS_TOKENS.some(token => lower.includes(token))) return '';
  return cleaned;
}

function sanitizeInlineStyle(raw: string): string {
  const cleaned = stripCssComments(raw);
  if (!cleaned.trim()) return '';
  const kept: string[] = [];
  for (const part of cleaned.split(';')) {
    const decl = part.trim();
    if (!decl) continue;
    const colon = decl.indexOf(':');
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim();
    const val = decl.slice(colon + 1).trim();
    if (!prop || !val || !/^[a-zA-Z-]+$/u.test(prop)) continue;
    if (hasUnsafeCss(val)) continue;
    kept.push(`${prop}:${val}`);
  }
  return kept.join(';');
}

function sanitizeAttrValue(tag: string, key: string, raw: string): string | null {
  if (key === 'href') {
    return tag === 'a' && isSafeHref(raw) ? raw.trim() : null;
  }
  if (key === 'cite') {
    return (tag === 'blockquote' || tag === 'q') && isSafeHref(raw) ? raw.trim() : null;
  }
  if (key === 'src') {
    return tag === 'img' && isSafeImgSrc(raw) ? raw.trim() : null;
  }
  if (key === 'style') {
    const cleaned = sanitizeInlineStyle(raw);
    return cleaned || null;
  }
  if (key === 'target') {
    if (tag !== 'a') return null;
    const lower = raw.trim().toLowerCase();
    return lower === '_blank' || lower === '_self' ? lower : null;
  }
  if (GLOBAL_ATTRS.has(key)) return raw;
  if (TAG_ATTRS[tag]?.has(key)) return raw;
  return null;
}

function serializeSanitizedNode(node: Node): string {
  if (node.nodeType === 3) {
    return escapeHtmlText(node.textContent ?? '');
  }
  if (node.nodeType !== 1) {
    return '';
  }
  const el = node as Element;
  if (el.namespaceURI && el.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
    return '';
  }
  const tag = el.tagName.toLowerCase();
  if (DROP_SUBTREE_TAGS.has(tag)) {
    return '';
  }
  if (tag === 'style') {
    const safeCss = sanitizeStyleBlock(el.textContent ?? '');
    return safeCss ? `<style>${safeCss}</style>` : '';
  }
  if (!ALLOWED_TAGS.has(tag)) {
    let inner = '';
    for (const child of Array.from(el.childNodes)) {
      inner += serializeSanitizedNode(child);
    }
    return inner;
  }
  let attrs = '';
  const seen = new Set<string>();
  for (const attr of Array.from(el.attributes)) {
    const key = attr.name.toLowerCase();
    if (!key || key.startsWith('on') || seen.has(key)) continue;
    const val = sanitizeAttrValue(tag, key, attr.value);
    if (val === null) continue;
    seen.add(key);
    attrs += ` ${key}="${escapeHtmlAttr(val)}"`;
  }
  if (VOID_TAGS.has(tag)) {
    return `<${tag}${attrs}>`;
  }
  let children = '';
  for (const child of Array.from(el.childNodes)) {
    children += serializeSanitizedNode(child);
  }
  return `<${tag}${attrs}>${children}</${tag}>`;
}

/**
 * Fallback sanitizer for SSR environments where `DOMParser` is unavailable.
 * Strips HTML comments, dangerous containers, meta/base/link tags, and unsafe attributes so
 * server-rendered `srcDoc` never emits `<meta http-equiv="refresh">` or `<script>`.
 */
function sanitizeMailHtmlFallback(raw: string): string {
  let out = raw.replace(/<!--[\s\S]*?-->/gu, '');
  out = out.replace(
    /<(script|style|iframe|frame|frameset|object|embed|applet|svg|math|form|noscript|template|textarea|title|noembed|noframes|xmp)\b[^>]*>[\s\S]*?<\/\1\s*>/giu,
    ''
  );
  out = out.replace(/<\/?(meta|base|link|script|iframe|frame|frameset|object|embed|applet|svg|math|form|input|button|select|option|textarea|noscript|template|title|head|!doctype)\b[^>]*>/giu, '');
  out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu, '');
  out = out.replace(/\b(href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html|data:image\/svg\+xml)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html|data:image\/svg\+xml)[^']*')/giu, '');
  return out;
}

/**
 * Client-side defense-in-depth HTML sanitizer for `MailHtmlFrame` `srcDoc`.
 * Strips `<meta http-equiv="refresh">`, `<base>`, `<link>`, scripts, foreign namespaces,
 * event handlers, and dangerous URLs before injecting into the sandboxed iframe.
 */
export function sanitizeMailHtml(raw: string): string {
  if (!raw) return '';
  if (typeof document !== 'undefined' && typeof document.implementation?.createHTMLDocument === 'function') {
    try {
      const inertDoc = document.implementation.createHTMLDocument('');
      const template = inertDoc.createElement('template');
      template.innerHTML = raw;
      let out = '';
      for (const child of Array.from(template.content.childNodes)) {
        out += serializeSanitizedNode(child);
      }
      return out;
    } catch {
      return escapeHtmlText(raw);
    }
  }
  if (typeof DOMParser === 'undefined') {
    return sanitizeMailHtmlFallback(raw);
  }
  try {
    const doc = new DOMParser().parseFromString(raw, 'text/html');
    let out = '';
    if (doc.head) {
      for (const child of Array.from(doc.head.childNodes)) {
        if (child.nodeType === 1 && (child as Element).tagName.toLowerCase() === 'style') {
          out += serializeSanitizedNode(child);
        }
      }
    }
    if (doc.body) {
      for (const child of Array.from(doc.body.childNodes)) {
        out += serializeSanitizedNode(child);
      }
    }
    return out;
  } catch {
    return escapeHtmlText(raw);
  }
}
