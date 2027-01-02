const ENGLISH = /\b(?:attach(?:ed|ing|ments?)|enclosed)\b/iu;
// "attachment", "attached here", "sent along", and "already attached" in Chinese.
const CHINESE = /\u9644\u4ef6|\u9644\u4e0a|\u968f\u9644|\u5df2\u9644/u;

/**
 * Whether what the writer wrote speaks of an attachment. `given` is text the composer put at the
 * end of the body itself (a quoted message, a signature); it and quoted `>` lines do not count, so
 * answering mail about an attachment asks nothing.
 */
export function mentionsAttachment(
  subject: string,
  body: string,
  given: readonly string[] = []
): boolean {
  let own = body;
  for (const text of given) {
    if (text !== '' && own.endsWith(text)) own = own.slice(0, own.length - text.length);
  }
  own = own
    .split('\n')
    .filter(line => !line.trimStart().startsWith('>'))
    .join('\n');
  return [subject, own].some(text => ENGLISH.test(text) || CHINESE.test(text));
}
