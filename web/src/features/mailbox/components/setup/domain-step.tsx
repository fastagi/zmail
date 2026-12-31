'use client';

import { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMailOrganizationId } from '@/features/mailbox/components/mail-organization';
import { usePreviewMailDomain } from '@/features/mailbox/hooks/use-mailbox';
import type { MailDomain } from '@/features/mailbox/types';
import { resolveMailboxErrorKey } from '@/features/mailbox/utils/mailbox-error';
import {
  extractDomain,
  isPublicMailDomain,
  isReady,
  looksLikeDomain,
} from '@/features/mailbox/utils/setup-step';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { useT } from '@/i18n';

import type { DomainLookup } from './company-mail-setup';
import { StepScreen } from './setup-frame';

/** Answers about the name itself; any other failure only means the lookup did not work. */
function isRefusal(failure: unknown): boolean {
  return (
    failure instanceof ApiError &&
    (failure.status === 401 ||
      failure.status === 403 ||
      failure.errorCode === ApiErrorCode.MAILBOX_DOMAIN_INVALID ||
      failure.errorCode === ApiErrorCode.MAILBOX_DOMAIN_TAKEN)
  );
}

/** Screen 1: the company's domain, typed or pasted as a web or email address. */
export function DomainStep({
  domains,
  initial,
  onLookup,
  onResume,
}: {
  domains: readonly MailDomain[];
  initial: string;
  onLookup: (lookup: DomainLookup) => void;
  onResume: (domain: MailDomain) => void;
}) {
  const t = useT('mailbox');
  const preview = usePreviewMailDomain(useMailOrganizationId());
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const name = extractDomain(value);
  const unfinished = domains.filter(
    domain => !isReady(domain) || (domain.mailbox_count ?? 0) === 0
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (preview.isPending) return;
    setError(null);
    if (!looksLikeDomain(name)) {
      setError(t('setup.domain.invalid'));
      return;
    }
    if (isPublicMailDomain(name)) {
      setError(t('setup.domain.public', { domain: name }));
      return;
    }
    const connected = domains.find(domain => domain.name === name);
    if (connected) {
      onResume(connected);
      return;
    }
    try {
      const answer = await preview.mutateAsync(name);
      onLookup({ name: answer.name, preview: answer });
    } catch (failure) {
      if (isRefusal(failure)) setError(t(resolveMailboxErrorKey(failure)));
      else onLookup({ name, preview: null });
    }
  };

  return (
    <StepScreen
      title={t('setup.domain.title')}
      description={t('setup.domain.hint')}
      actions={
        <Button type="submit" form="setup-domain" loading={preview.isPending}>
          {t('setup.domain.action')}
        </Button>
      }
    >
      {unfinished.length > 0 ? (
        <ul className="max-w-md divide-y divide-dashed divide-border-main border-y border-border-main">
          {unfinished.map(domain => (
            <li key={domain.id}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left focus-ring hover:bg-row-hover"
                onClick={() => onResume(domain)}
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium break-words">
                    {t('setup.entry.resume', { domain: domain.name })}
                  </span>
                  <span className="block text-[13px] text-text-muted">
                    {t('setup.entry.resumeHint')}
                  </span>
                </span>
                <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        id="setup-domain"
        className="max-w-md space-y-2"
        noValidate
        onSubmit={event => void submit(event)}
      >
        <Label htmlFor="setup-domain-name">{t('setup.domain.label')}</Label>
        <Input
          id="setup-domain-name"
          value={value}
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="acme.com"
          errorText={error ?? undefined}
          error={error !== null}
          onChange={event => {
            setValue(event.target.value);
            setError(null);
          }}
        />
        {name !== '' && name !== value.trim().toLowerCase() && error === null ? (
          <p className="text-[13px] text-text-muted" aria-live="polite">
            {t('setup.domain.using', { domain: name })}
          </p>
        ) : null}
      </form>
    </StepScreen>
  );
}
