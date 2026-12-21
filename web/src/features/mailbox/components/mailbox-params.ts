/** Query parameter of the mail pages that names the organization they show. */
export const MAIL_ORGANIZATION_PARAM = 'org';

/** Query parameter naming the open mailbox; the organization stays in `org`. */
export const MAILBOX_PARAM = 'mailbox';

/**
 * Query parameter that opens a new message as the page loads, on the draft kept in this browser:
 * the composer's way back after signing in again (`compose=new`).
 */
export const COMPOSE_PARAM = 'compose';
export const COMPOSE_RESUME = 'new';
/** `compose=drafts` opens the saved drafts. */
export const COMPOSE_DRAFTS = 'drafts';

/**
 * Query parameters naming mail of one organization: the open message, the narrowed mailbox or
 * role, and the open mailbox. A link moved to another organization drops them.
 */
export const ORGANIZATION_SCOPED_PARAMS = ['open', 'box', 'role', MAILBOX_PARAM] as const;

const storedMailboxPattern = /^[1-9]\d{0,15}$/u;

function storageKey(organizationId: number): string {
  return `zmail.mailbox.${organizationId}`;
}

/** The mailbox last opened in this organization, which a new message starts from. */
export function readStoredMailboxId(organizationId: number): number | null {
  try {
    const raw = window.localStorage.getItem(storageKey(organizationId)) ?? '';
    return storedMailboxPattern.test(raw) ? Number(raw) : null;
  } catch {
    return null;
  }
}

export function writeStoredMailboxId(organizationId: number, mailboxId: number): void {
  try {
    window.localStorage.setItem(storageKey(organizationId), String(mailboxId));
  } catch {
    // Storage may be unavailable; the URL still names the mailbox.
  }
}
