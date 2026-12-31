'use client';

import type { RefObject } from 'react';
import { Plus } from 'lucide-react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MAIL_DOMAIN_NAME_MAX_LENGTH } from '@/features/mailbox/schemas';
import type { MailDomainCapability } from '@/features/mailbox/types';
import { useT } from '@/i18n';
import { cn } from '@/utils';

import { useConnectDomainForm } from './use-connect-domain-form';

export { connectDomainErrorKey } from './use-connect-domain-form';

export function ConnectDomainForm({
  another,
  ownDNS = false,
  formRef,
  inputRef,
}: {
  /** The organization already has a domain, so this one is another. */
  another: boolean;
  /** The instance has no Cloudflare: the domain's records go to the organization's own DNS host. */
  ownDNS?: boolean;
  formRef: RefObject<HTMLFormElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const t = useT('mailbox');
  const {
    name,
    value,
    capability,
    current,
    confirming,
    error,
    busy,
    lookUp,
    choose,
    changeName,
    submit,
  } = useConnectDomainForm();

  const capabilities: { value: MailDomainCapability; label: string; hint: string }[] = [
    {
      value: 'send_receive',
      label: t('domain.capabilitySendReceive'),
      hint: t(
        ownDNS ? 'domain.capabilitySendReceiveHintOwnDNS' : 'domain.capabilitySendReceiveHint'
      ),
    },
    {
      value: 'send_only',
      label: t('domain.capabilitySendOnly'),
      hint: t('domain.capabilitySendOnlyHint'),
    },
  ];

  return (
    <form
      ref={formRef}
      className="scroll-mt-4 space-y-4 border-y border-border-main py-5"
      aria-labelledby="mail-domain-connect-title"
      onSubmit={submit}
    >
      <h3
        id="mail-domain-connect-title"
        className="text-[15px] font-medium tracking-[-0.015em] text-text-main"
      >
        {t(another ? 'domain.connectAnotherTitle' : 'domain.connectTitle')}
      </h3>
      <div className="space-y-2">
        <Label htmlFor="mail-domain-name-input">{t('domain.connectLabel')}</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            ref={inputRef}
            id="mail-domain-name-input"
            className="w-full max-w-sm flex-1"
            value={name}
            maxLength={MAIL_DOMAIN_NAME_MAX_LENGTH}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={busy}
            placeholder={t('domain.connectPlaceholder')}
            aria-describedby="mail-domain-name-hint"
            onChange={event => changeName(event.target.value)}
            onBlur={() => {
              if (value !== '') void lookUp(value);
            }}
          />
          <Button type="submit" loading={busy} icon={<Plus className="size-4" />}>
            {t('domain.connectAction')}
          </Button>
        </div>
        <p id="mail-domain-name-hint" className="max-w-[640px] text-[13px] text-text-muted">
          {t(ownDNS ? 'domain.connectWhenOwnDNS' : 'domain.connectWhen')}
        </p>
      </div>
      <fieldset className="space-y-2" disabled={busy}>
        <legend className="text-sm font-medium">{t('domain.capabilityLabel')}</legend>
        <div className="grid max-w-[640px] divide-y divide-border-main rounded-md border border-border-main sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          {capabilities.map(option => (
            <label
              key={option.value}
              className={cn(
                'flex cursor-pointer gap-2.5 p-3 text-sm transition-colors hover:bg-row-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand',
                capability === option.value && 'bg-row-selected hover:bg-row-selected'
              )}
            >
              <input
                type="radio"
                name="mail-domain-capability"
                value={option.value}
                checked={capability === option.value}
                className="mt-0.5 accent-primary"
                // Clicking the checked option is a choice too, though nothing changes.
                onClick={() => choose(option.value)}
                onChange={() => choose(option.value)}
              />
              <span className="space-y-0.5">
                <span className="block font-medium">{option.label}</span>
                <span className="block text-xs text-muted-foreground">{option.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {current && current.suggested_capability === 'send_only' ? (
        <Alert
          data-testid="mail-domain-subdomain-hint"
          className="border border-warning/40 bg-transparent text-warning"
        >
          <AlertDescription className="break-words">
            {t('domain.subdomainHint', {
              domain: current.name,
              hosts: current.existing_mx.join(', '),
              apex: current.apex,
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {confirming ? (
        <p role="status" className="text-sm font-medium">
          {t('domain.capabilityConfirm')}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      ) : null}
    </form>
  );
}
