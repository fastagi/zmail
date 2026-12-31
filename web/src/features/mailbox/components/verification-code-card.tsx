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
      className="animate-fade flex flex-wrap items-center gap-x-3 gap-y-2"
    >
      <KeyRound className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
      <p className="label-mono text-text-muted">{t('message.codeTitle')}</p>
      <button
        type="button"
        title={t('message.codeCopy')}
        onClick={() => void copy()}
        className="rounded-sm font-mono text-xl leading-tight font-medium tracking-[0.16em] text-text-main tabular-nums focus-ring"
      >
        {code}
      </button>
      <Button
        type="button"
        size="xs"
        variant="outline"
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
