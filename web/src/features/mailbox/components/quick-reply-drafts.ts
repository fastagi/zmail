/** A reply typed in the reading pane's quick reply box and not yet sent. */
export interface QuickReplyDraft {
  mode: 'reply' | 'replyAll';
  body: string;
  /** Details a saved reply left to fill in, checked before sending. */
  hints?: readonly string[];
}

// Held for this page only: moving to another message and back finds the text again, while a reload
// or a new tab starts empty. Keys carry the signed-in user, so another account in this tab never
// sees it.
const drafts = new Map<string, QuickReplyDraft>();

/** Where the quick reply to one message is kept, for one user of one organization. */
export function quickReplyDraftKey(
  userId: string | undefined,
  organizationId: number,
  mailboxId: number,
  messageId: number
): string {
  return `${userId ?? 'anonymous'}.${String(organizationId)}.${String(mailboxId)}.${String(messageId)}`;
}

export function readQuickReplyDraft(key: string): QuickReplyDraft | null {
  return drafts.get(key) ?? null;
}

/** Keeps `draft` at `key`; an empty body forgets it, since there is nothing to lose. */
export function writeQuickReplyDraft(key: string, draft: QuickReplyDraft | null): void {
  if (draft === null || draft.body.trim() === '') drafts.delete(key);
  else drafts.set(key, draft);
}

/** Forgets every kept quick reply; tests start from an empty page. */
export function forgetQuickReplyDrafts(): void {
  drafts.clear();
}

/**
 * Puts what the member typed above the quoted original, so taking a draft into the full composer
 * (popping out a quick reply, using a triage draft) keeps their words first.
 */
export function withTypedBody<T extends { body?: string }>(draft: T, typed: string | undefined): T {
  const text = typed?.trim() ? typed.replace(/\s+$/u, '') : '';
  if (!text) return draft;
  return { ...draft, body: draft.body ? `${text}\n\n${draft.body}` : text };
}
