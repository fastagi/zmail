'use client';

import { Check, Copy, KeyRound } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { extractVerificationCode } from '@/features/mailbox/utils/verification-code';
import { useT } from '@/i18n';

/**
 * The one-time code of a sign-in or verification email, large and one click from the clipboard,
 * above the body. Renders nothing when the mail has no clear code. Loaded lazily by the reader.
 */
export default function VerificationCodeCard({
  subject,
  text,
  html,
}: {
  subject: string;
  text: string | null | undefined;
  html: string | null | undefined;
}) {
  const t = useT('mailbox');
  const code = useMemo(() => extractVerificationCode(subject, text, html), [subject, text, html]);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    []
  );
  if (!code) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast.success(t('message.codeCopied'));
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      toast.error(t('message.codeCopyFailed'));
    }
  };

  return (
    <div
      role="region"
      aria-label={t('message.codeTitle')}
      data-verification-code=""
      className="animate-fade flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-primary/20 bg-primary/5 px-3.5 py-3"
    >
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
      >
        <KeyRound className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="text-xs text-text-muted">{t('message.codeTitle')}</p>
        <button
          type="button"
          title={t('message.codeCopy')}
          onClick={() => void copy()}
          className="rounded font-mono text-2xl leading-tight font-semibold tracking-[0.2em] text-text-main tabular-nums focus-ring"
        >
          {code}
        </button>
      </div>
      <Button
        type="button"
        size="xs"
        variant={copied ? 'secondary' : 'default'}
        className="ml-auto"
        icon={
          copied ? (
            <Check className="size-3.5" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )
        }
        onClick={() => void copy()}
      >
        {copied ? t('message.codeCopied') : t('message.codeCopy')}
      </Button>
    </div>
  );
}
