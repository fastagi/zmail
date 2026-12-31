import { BRAND_MARK } from '@/features/mailbox/utils/template-gallery/blocks';
import { parseTemplate } from '@/features/mailbox/utils/template-render';

export interface ReplyText {
  text: string;
  /** The bracketed details left to fill in, in the order they appear. */
  hints: string[];
}

/** A sender's display name, or nothing when it is empty or only repeats an address. */
export function greetingName(displayName: string): string {
  const name = displayName.replace(/\s+/gu, ' ').trim();
  return name.includes('@') ? '' : name;
}

/**
 * A template's plain text as a reply to one person: their name and the template's own defaults
 * are filled in, and every other variable becomes a `[hint]`. Null when the source is malformed.
 */
export function replyText(
  source: string,
  {
    firstName,
    signature = '',
    prompts = {},
  }: {
    firstName: string;
    /** Takes the place of the brand mark in built-in wording. */
    signature?: string;
    prompts?: Readonly<Record<string, string>>;
  }
): ReplyText | null {
  const parts = parseTemplate(source);
  if (!parts) return null;
  const hints = new Set<string>();
  const text = parts
    .map(part => {
      if (part.kind === 'literal') return part.text.replaceAll(BRAND_MARK, () => signature);
      if (part.name === 'first_name' && firstName !== '') return firstName;
      if (part.fallback !== null) return part.fallback;
      const hint = `[${prompts[part.name] ?? part.name}]`;
      hints.add(hint);
      return hint;
    })
    .join('')
    .trim();
  return { text, hints: [...hints] };
}

/** The text with the reply put in at `position`, on lines of its own, and where the reply starts. */
export function insertReply(
  body: string,
  reply: string,
  position: number
): { body: string; start: number; end: number } {
  const before = body.slice(0, position);
  const after = body.slice(position);
  const lead = before !== '' && !before.endsWith('\n') ? '\n' : '';
  const tail = after !== '' && !after.startsWith('\n') ? '\n' : '';
  return {
    body: before + lead + reply + tail + after,
    start: before.length + lead.length,
    end: before.length + lead.length + reply.length,
  };
}
