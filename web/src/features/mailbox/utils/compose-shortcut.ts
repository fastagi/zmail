/**
 * What a key press in the composer asks for, as in Gmail: Ctrl/Cmd Enter sends, Ctrl/Cmd Shift C
 * opens Cc, and Ctrl/Cmd Shift B opens Bcc. Null for any other key, or while text is composed.
 */
export function composeShortcut(event: KeyboardEvent): 'send' | 'cc' | 'bcc' | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing) return null;
  if (event.key === 'Enter') return 'send';
  if (!event.shiftKey) return null;
  const key = event.key.toLowerCase();
  return key === 'c' ? 'cc' : key === 'b' ? 'bcc' : null;
}
