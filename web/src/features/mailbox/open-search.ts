/** Asks the inbox on the page to open its search, as ⌘K does there. */
export const OPEN_INBOX_SEARCH_EVENT = 'zmail:open-inbox-search';

export function openInboxSearch(): void {
  window.dispatchEvent(new Event(OPEN_INBOX_SEARCH_EVENT));
}
