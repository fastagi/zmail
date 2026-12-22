'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { Languages, ThumbsDown, ThumbsUp } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { AiMark, assistErrorKey } from '@/features/mailbox/components/ai-assist-shared';
import {
  assistLanguageFor,
  assistLanguageForLocale,
  looksForeign,
  type MailAssistLanguage,
} from '@/features/mailbox/assist-schemas';
import {
  useMailRewrite,
  useMailSummary,
  useMailTranslation,
} from '@/features/mailbox/hooks/use-mail-assist';
import type { MailMessage } from '@/features/mailbox/types';
import { useT } from '@/i18n';
import { cn } from '@/utils';

/**
 * The AI summary of the open message's thread in the reader's language: a few lines, what is asked
 * of them with any due date, and quick replies that open the reply box. A message in another
 * language is translated straight away, and its quick replies are put into the sender's language
 * before they reach the reply box. Nothing here is stored; feedback stays on this screen.
 */
export function AiSummaryCard({
  organizationId,
  mailboxId,
  message,
  onQuickReply,
}: {
  organizationId: number;
  mailboxId: number;
  message: MailMessage;
  onQuickReply?: (text: string) => void;
}) {
  const t = useT('mailbox');
  const language = assistLanguageForLocale(useLocale());
  const summary = useMailSummary(organizationId, mailboxId, message.id, language, true);
  const [feedback, setFeedback] = useState<'up' | 'down' | null>(null);
  const languageName = (code: string) =>
    isKnownLanguage(code) ? t(`assist.translate.languages.${code}`) : code;
  const foreign = looksForeign(
    `${message.subject}\n${message.text_body || message.html_body.replace(/<[^>]+>/g, ' ')}`,
    language
  );
  const sourceLanguage = summary.data?.source_language;
  const offerTranslation =
    sourceLanguage !== undefined && sourceLanguage !== ''
      ? !sourceLanguage.startsWith(language.split('-')[0] ?? language)
      : foreign;
  // Replies go out in the sender's language when assist can write it.
  const replyLanguage = offerTranslation ? assistLanguageFor(sourceLanguage) : undefined;
  const rewrite = useMailRewrite(organizationId);
  const [translating, setTranslating] = useState<string | null>(null);
  const [replyError, setReplyError] = useState<unknown>(null);
  const pickReply = (reply: string) => {
    if (!onQuickReply) return;
    if (!replyLanguage || replyLanguage === language) {
      onQuickReply(reply);
      return;
    }
    setTranslating(reply);
    setReplyError(null);
    rewrite.mutate(
      { mailboxId, text: reply, action: 'translate', language: replyLanguage },
      {
        onSuccess: text => onQuickReply(text),
        onError: error => setReplyError(error),
        onSettled: () => setTranslating(null),
      }
    );
  };

  return (
    <div
      className="space-y-3 rounded-[10px] border border-[#E4DDFF] bg-[#F5F3FF] p-3.5 text-[#3B2A8F] dark:border-white/10 dark:bg-white/[0.04] dark:text-text-main"
      data-ai-summary=""
      aria-busy={summary.isPending}
    >
      <p className="flex items-center gap-1.5 text-xs font-semibold">
        <AiMark />
        {t('assist.summary.title')}
      </p>

      {summary.isPending ? (
        <div className="space-y-2" aria-label={t('assist.summary.loading')}>
          <Skeleton className="h-3.5 w-11/12" />
          <Skeleton className="h-3.5 w-8/12" />
        </div>
      ) : summary.error ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <p role="alert" className="text-error">
            {t(assistErrorKey(summary.error))}
          </p>
          <Button type="button" size="xs" variant="ghost" onClick={() => void summary.refetch()}>
            {t('assist.summary.retry')}
          </Button>
        </div>
      ) : summary.data ? (
        <>
          <ul className="list-disc space-y-1 pl-4 text-[13px] leading-relaxed">
            {summary.data.points.map(point => (
              <li key={point}>{point}</li>
            ))}
          </ul>
          {summary.data.asks.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold tracking-wide uppercase opacity-70">
                {t('assist.summary.asks')}
              </p>
              <ul className="space-y-1 text-[13px]">
                {summary.data.asks.map(ask => (
                  <li key={ask.text} className="flex items-start gap-2">
                    <span
                      aria-hidden="true"
                      className="mt-[5px] size-2.5 shrink-0 rounded-[3px] border border-current opacity-60"
                    />
                    <span>
                      {ask.text}
                      {ask.due_at ? (
                        <span className="ml-1.5 rounded bg-white/70 px-1.5 py-px text-[11px] font-medium text-[#B4232C] dark:bg-white/10">
                          {t('assist.summary.due', { date: ask.due_at })}
                        </span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {onQuickReply && summary.data.quick_replies.length > 0 ? (
            <div
              role="group"
              aria-label={t('assist.summary.quickReplies')}
              className="flex flex-wrap gap-1.5"
            >
              {summary.data.quick_replies.map(reply => (
                <button
                  key={reply}
                  type="button"
                  onClick={() => pickReply(reply)}
                  disabled={translating !== null}
                  aria-busy={translating === reply}
                  className="inline-flex h-7 disabled:opacity-60 items-center rounded-full border border-[#E4DDFF] bg-white px-3 text-xs font-medium text-[#3B2A8F] transition-colors focus-ring hover:border-[#5B3FD1] dark:border-white/10 dark:bg-white/[0.06] dark:text-text-main"
                >
                  {reply}
                </button>
              ))}
            </div>
          ) : null}
          {onQuickReply &&
          summary.data.quick_replies.length > 0 &&
          replyLanguage &&
          replyLanguage !== language ? (
            <p className="text-[11px] opacity-80" data-ai-reply-language="">
              {translating !== null
                ? t('assist.summary.translatingReply', { language: languageName(replyLanguage) })
                : t('assist.summary.replyIn', { language: languageName(replyLanguage) })}
            </p>
          ) : null}
          {replyError ? (
            <p role="alert" className="text-xs text-error">
              {t(assistErrorKey(replyError))}
            </p>
          ) : null}
          <div className="flex items-center gap-1 text-[11px] opacity-80">
            <span>{feedback ? t('assist.summary.thanks') : t('assist.summary.feedback')}</span>
            {(['up', 'down'] as const).map(value => (
              <button
                key={value}
                type="button"
                aria-pressed={feedback === value}
                aria-label={
                  value === 'up' ? t('assist.summary.helpful') : t('assist.summary.notHelpful')
                }
                onClick={() => setFeedback(value)}
                className={cn(
                  'inline-flex size-6 items-center justify-center rounded-md focus-ring hover:bg-white/70 dark:hover:bg-white/10',
                  feedback === value && 'bg-white/80 dark:bg-white/10'
                )}
              >
                {value === 'up' ? (
                  <ThumbsUp className="size-3.5" />
                ) : (
                  <ThumbsDown className="size-3.5" />
                )}
              </button>
            ))}
          </div>
        </>
      ) : null}

      {offerTranslation ? (
        <AiTranslation
          organizationId={organizationId}
          mailboxId={mailboxId}
          messageId={message.id}
          language={language}
          sourceLanguage={sourceLanguage}
        />
      ) : null}
    </div>
  );
}

/** A translation of the open message, fetched only when the reader asks for it. */
function AiTranslation({
  organizationId,
  mailboxId,
  messageId,
  language,
  sourceLanguage,
}: {
  organizationId: number;
  mailboxId: number;
  messageId: number;
  language: MailAssistLanguage;
  sourceLanguage: string | undefined;
}) {
  const t = useT('mailbox');
  // Mail in another language is translated as soon as it opens; the reader can fold it away.
  const [open, setOpen] = useState(true);
  const translation = useMailTranslation(organizationId, mailboxId, messageId, language, open);
  const languageName = (code: string | undefined) =>
    code && isKnownLanguage(code) ? t(`assist.translate.languages.${code}`) : (code ?? '');

  if (!open) {
    return (
      <Button
        type="button"
        size="xs"
        variant="outline"
        icon={<Languages className="size-3.5" />}
        onClick={() => setOpen(true)}
        data-ai-translate=""
      >
        {t('assist.translate.action', { language: languageName(language) })}
      </Button>
    );
  }
  return (
    <div
      className="space-y-2 rounded-lg border border-[#E4DDFF] bg-white p-3 text-text-main dark:border-white/10 dark:bg-white/[0.03]"
      data-ai-translation=""
    >
      <div className="flex items-center gap-2 text-xs">
        <Languages className="size-3.5 text-[#5B3FD1]" aria-hidden="true" />
        <span className="font-medium">
          {t('assist.translate.title', {
            language: languageName(translation.data?.source_language || sourceLanguage),
          })}
        </span>
        <span className="flex-1" />
        <Button type="button" size="xs" variant="ghost" onClick={() => setOpen(false)}>
          {t('assist.translate.showOriginal')}
        </Button>
      </div>
      {translation.isPending ? (
        <div className="space-y-2" aria-label={t('assist.translate.loading')}>
          <Skeleton className="h-3.5 w-10/12" />
          <Skeleton className="h-3.5 w-9/12" />
          <Skeleton className="h-3.5 w-6/12" />
        </div>
      ) : translation.error ? (
        <p role="alert" className="text-xs text-error">
          {t(assistErrorKey(translation.error))}
        </p>
      ) : translation.data ? (
        <div className="space-y-1.5">
          {translation.data.subject ? (
            <p className="text-[13px] font-semibold">{translation.data.subject}</p>
          ) : null}
          <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{translation.data.body}</p>
        </div>
      ) : null}
    </div>
  );
}

const KNOWN = ['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko', 'fr', 'de', 'es'] as const;
function isKnownLanguage(code: string): code is (typeof KNOWN)[number] {
  return (KNOWN as readonly string[]).includes(code);
}
