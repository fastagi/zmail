/**
 * Deterministic sender avatar monograms on one neutral badge.
 * Pure helper with no React or DOM dependencies.
 */

const AVATAR_CLASS = 'bg-avatar-bg text-text-subtle';

const CJK_RE = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u;
const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

export interface SenderAvatarProps {
  monogram: string;
  className: string;
}

function extractMonogram(raw: string): string {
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

/**
 * Returns a deterministic 1-2 character monogram and the neutral Tailwind badge classes
 * for a sender's display name or email address.
 */
export function senderAvatarProps(nameOrAddress: string): SenderAvatarProps {
  return {
    monogram: extractMonogram(nameOrAddress),
    className: AVATAR_CLASS,
  };
}
