import {
  array,
  maxLength,
  minLength,
  nullable,
  strictObject,
  string,
  type infer as Infer,
} from 'zod/mini';

/** Limits from `contracts/mail/TRIAGE_AND_AGENTS.md`, section Reading And Writing Help. */
export const MAIL_ASSIST_LANGUAGES = [
  'zh-Hans',
  'zh-Hant',
  'en',
  'ja',
  'ko',
  'fr',
  'de',
  'es',
] as const;
export const MAIL_REWRITE_ACTIONS = [
  'shorter',
  'formal',
  'friendly',
  'fix',
  'translate',
  'custom',
] as const;
export const MAIL_REWRITE_TEXT_MAX = 8000;
export const MAIL_REWRITE_INSTRUCTIONS_MAX = 500;
export const MAIL_TRANSLATION_BODY_MAX = 12_000;
const LINE_MAX = 200;

export type MailAssistLanguage = (typeof MAIL_ASSIST_LANGUAGES)[number];
export type MailRewriteAction = (typeof MAIL_REWRITE_ACTIONS)[number];

/** A thread summary: what happened, what is asked of the reader, and short replies to send. */
export const mailSummarySchema = strictObject({
  points: array(string().check(maxLength(LINE_MAX))).check(minLength(1), maxLength(4)),
  asks: array(
    strictObject({ text: string().check(maxLength(LINE_MAX)), due_at: nullable(string()) })
  ).check(maxLength(4)),
  quick_replies: array(string().check(maxLength(LINE_MAX))).check(maxLength(3)),
  source_language: string(),
});

/** One message in another language; never stored. */
export const mailTranslationSchema = strictObject({
  source_language: string(),
  subject: string(),
  body: string().check(minLength(1), maxLength(MAIL_TRANSLATION_BODY_MAX)),
});

/** Rewritten text for the writer to review. */
export const mailRewriteSchema = strictObject({
  text: string().check(minLength(1), maxLength(MAIL_REWRITE_TEXT_MAX)),
});

export type MailSummary = Infer<typeof mailSummarySchema>;
export type MailTranslation = Infer<typeof mailTranslationSchema>;
export type MailRewrite = Infer<typeof mailRewriteSchema>;

export interface MailRewriteInput {
  text: string;
  action: MailRewriteAction;
  language?: MailAssistLanguage;
  instructions?: string;
}

/**
 * The assist language closest to a BCP 47 code the model reported (`en-US`, `zh-TW`), or undefined
 * when it is none of the ones assist writes in.
 */
export function assistLanguageFor(code: string | undefined): MailAssistLanguage | undefined {
  if (!code) return undefined;
  const lower = code.toLowerCase();
  if (lower.startsWith('zh')) {
    return /hant|tw|hk|mo/.test(lower) ? 'zh-Hant' : 'zh-Hans';
  }
  const base = lower.split('-')[0];
  return (MAIL_ASSIST_LANGUAGES as readonly string[]).includes(base ?? '')
    ? (base as MailAssistLanguage)
    : undefined;
}

/** The assist language for a UI locale: `zh-*` reads Simplified Chinese, everything else English. */
export function assistLanguageForLocale(locale: string): MailAssistLanguage {
  if (locale.startsWith('zh')) return locale.includes('Hant') ? 'zh-Hant' : 'zh-Hans';
  const short = locale.split('-')[0];
  return (MAIL_ASSIST_LANGUAGES as readonly string[]).includes(short)
    ? (short as MailAssistLanguage)
    : 'en';
}

/** Whether text reads as another language than the reader's, judged by script. */
export function looksForeign(text: string, reader: MailAssistLanguage): boolean {
  const sample = text.slice(0, 600);
  const han = (sample.match(/\p{Script=Han}/gu) ?? []).length;
  const kana = (sample.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? []).length;
  const hangul = (sample.match(/\p{Script=Hangul}/gu) ?? []).length;
  const latin = (sample.match(/\p{Script=Latin}/gu) ?? []).length;
  const total = han + kana + hangul + latin;
  if (total < 12) return false;
  const share = (count: number) => count / total;
  switch (reader) {
    case 'zh-Hans':
    case 'zh-Hant':
      return share(han) < 0.2;
    case 'ja':
      return share(kana) + share(han) < 0.2;
    case 'ko':
      return share(hangul) < 0.2;
    default:
      return share(latin) < 0.5;
  }
}
