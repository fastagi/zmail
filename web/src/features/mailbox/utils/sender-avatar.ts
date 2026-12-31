const CJK_RE = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u;
const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

/** The one or two characters an avatar shows for a sender's display name or email address. */
export function senderMonogram(raw: string): string {
  const trimmed = raw.trim().replace(/^["'<\s]+|["'>\s]+$/g, '');
  if (!trimmed) return '?';

  const source = trimmed.includes('@') ? (trimmed.split('@')[0] ?? trimmed) : trimmed;
  const chars = Array.from(source);
  const firstMeaningful = chars.find(ch => WORD_CHAR_RE.test(ch));

  if (firstMeaningful && CJK_RE.test(firstMeaningful)) {
    return firstMeaningful;
  }

  const tokens = source
    .split(/[\s._+-]+/)
    .map(token => Array.from(token).find(ch => WORD_CHAR_RE.test(ch)) ?? '')
    .filter(Boolean);

  if (tokens.length >= 2) {
    if (CJK_RE.test(tokens[0])) return tokens[0];
    return `${tokens[0]}${tokens[1]}`.toUpperCase();
  }

  if (firstMeaningful) {
    return firstMeaningful.toUpperCase();
  }

  return chars[0]?.toUpperCase() ?? '?';
}
