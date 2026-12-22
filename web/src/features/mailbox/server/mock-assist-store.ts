import 'server-only';

import type {
  MailAssistLanguage,
  MailRewriteInput,
  MailSummary,
  MailTranslation,
} from '@/features/mailbox/assist-schemas';
import type { MailMessage } from '@/features/mailbox/types';

/**
 * Canned reading and writing help for the development mock. It reads only the message it is given
 * and stores nothing, like the API.
 */
const DUE = /(\d{4}-\d{2}-\d{2})/u;

function sourceLanguage(text: string): string {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
  if (/\p{Script=Hangul}/u.test(text)) return 'ko';
  if (/\p{Script=Han}/u.test(text)) return 'zh-Hans';
  return 'en';
}

function plainBody(message: MailMessage): string {
  const text = message.text_body || message.html_body.replace(/<[^>]+>/gu, ' ');
  return text.replace(/\s+/gu, ' ').trim();
}

export const mockAssistStore = {
  summary(message: MailMessage, language: MailAssistLanguage, withReplies: boolean): MailSummary {
    const zh = language.startsWith('zh');
    const sender = message.from.name || message.from.address;
    const body = plainBody(message);
    const first = body.split(/(?<=[.!?。！？])\s*/u)[0]?.slice(0, 160) || message.subject;
    const due = DUE.exec(`${message.subject} ${body}`)?.[1] ?? null;
    const asks: MailSummary['asks'] = [];
    if (/[?？]/u.test(body) || due) {
      asks.push({
        text: zh
          ? `回复 ${sender}：${message.subject}`
          : `Reply to ${sender} about ${message.subject}`,
        due_at: due,
      });
    }
    return {
      points: zh
        ? [`${sender} 来信：${message.subject}`, first]
        : [`${sender} wrote about ${message.subject}.`, first],
      asks,
      quick_replies: withReplies
        ? zh
          ? ['收到，我来处理。', '能再说明一下细节吗？', '今天之内给你答复。']
          : [
              "Got it, I'll take care of this.",
              'Could you share a few more details?',
              "I'll get back to you today.",
            ]
        : [],
      source_language: sourceLanguage(`${message.subject} ${body}`),
    };
  },

  translation(message: MailMessage, language: MailAssistLanguage): MailTranslation {
    const body = message.text_body || plainBody(message) || message.subject;
    return {
      source_language: sourceLanguage(`${message.subject} ${body}`),
      subject: `[${language}] ${message.subject}`,
      body: `[${language}] ${body}`,
    };
  },

  rewrite(input: MailRewriteInput): string {
    const text = input.text.trim();
    switch (input.action) {
      case 'shorter':
        return text.length > 60 ? `${text.slice(0, 60).trimEnd()}…` : text;
      case 'fix':
        return text.replace(/\s+([,.!?，。！？])/gu, '$1').replace(/\s{2,}/gu, ' ');
      case 'translate':
        return `[${input.language ?? 'en'}] ${text}`;
      case 'custom':
        return `${text}\n\n(${input.instructions ?? ''})`;
      default:
        return `[${input.action}] ${text}`;
    }
  },
};
