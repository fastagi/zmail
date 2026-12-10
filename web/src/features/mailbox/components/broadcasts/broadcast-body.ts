/**
 * The HTML body of a broadcast written as plain text: escaped, with blank lines as paragraphs and
 * single line breaks kept. Placeholders such as `{{first_name}}` pass through untouched, so the API
 * fills them per recipient (and escapes the values) when it sends.
 */
export function broadcastBodyHtml(text: string): string {
  const escape = (value: string) =>
    value
      .replace(/&/gu, '&amp;')
      .replace(/</gu, '&lt;')
      .replace(/>/gu, '&gt;')
      .replace(/"/gu, '&quot;');
  return text
    .trim()
    .split(/\n\s*\n/u)
    .filter(paragraph => paragraph.trim() !== '')
    .map(paragraph => `<p>${escape(paragraph.trim()).replace(/\n/gu, '<br>')}</p>`)
    .join('\n');
}
