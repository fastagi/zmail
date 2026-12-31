'use client';

import type { RefObject } from 'react';

import { Button } from '@/components/ui/button';
import { ComposeRow } from '@/features/mailbox/components/compose-row';
import { RecipientChipsInput } from '@/features/mailbox/components/recipient-chips-input';
import type { RecipientSuggestion } from '@/features/mailbox/utils/recipient-suggestions';
import { useT } from '@/i18n';

interface ComposeRecipientFieldsProps {
  toRef: RefObject<HTMLTextAreaElement | null>;
  ccRef: RefObject<HTMLTextAreaElement | null>;
  bccRef: RefObject<HTMLTextAreaElement | null>;
  to: string;
  cc: string;
  bcc: string;
  badTo: readonly string[];
  badCc: readonly string[];
  badBcc: readonly string[];
  disabled: boolean;
  suggest: (query: string, taken: readonly string[]) => RecipientSuggestion[];
  onChangeTo: (next: string) => void;
  onChangeCc: (next: string) => void;
  onChangeBcc: (next: string) => void;
  /** Whether the field is asked for; an address in it shows it anyway. */
  ccOpen: boolean;
  bccOpen: boolean;
  onOpenCc: () => void;
  onOpenBcc: () => void;
}

/**
 * The To, Cc, and Bcc rows of the composer. Cc and Bcc stay behind two small buttons at the end of
 * To until they are asked for or hold an address. How to separate addresses is always described
 * to assistive technology, and shown once an address is refused.
 */
export function ComposeRecipientFields({
  toRef,
  ccRef,
  bccRef,
  to,
  cc,
  bcc,
  badTo,
  badCc,
  badBcc,
  disabled,
  suggest,
  onChangeTo,
  onChangeCc,
  onChangeBcc,
  ccOpen,
  bccOpen,
  onOpenCc,
  onOpenBcc,
}: ComposeRecipientFieldsProps) {
  const t = useT('mailbox');
  const shared = {
    disabled,
    suggest,
    suggestionsLabel: t('compose.recipientSuggestions'),
    removeLabel: (address: string) => t('compose.removeRecipient', { address }),
    invalidChipLabel: (address: string) => t('compose.invalidRecipientChip', { address }),
  };
  const showCc = ccOpen || cc !== '';
  const showBcc = bccOpen || bcc !== '';
  const errorText = (bad: readonly string[]) =>
    bad.length > 0 ? (
      <>
        {t('compose.invalidRecipients', { addresses: bad.join(', ') })}
        <span className="block text-text-muted">{t('compose.recipientsHint')}</span>
      </>
    ) : undefined;
  const toggleClassName = 'px-2 font-normal text-text-muted max-sm:h-10 max-sm:min-w-10';

  return (
    <>
      <ComposeRow
        label={t('compose.to')}
        htmlFor="mail-compose-to"
        trailing={
          showCc && showBcc ? null : (
            <>
              {showCc ? null : (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className={toggleClassName}
                  disabled={disabled}
                  aria-label={t('compose.addCc')}
                  title={t('compose.addCcHint')}
                  onClick={onOpenCc}
                >
                  {t('compose.cc')}
                </Button>
              )}
              {showBcc ? null : (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className={toggleClassName}
                  disabled={disabled}
                  aria-label={t('compose.addBcc')}
                  title={t('compose.addBccHint')}
                  onClick={onOpenBcc}
                >
                  {t('compose.bcc')}
                </Button>
              )}
            </>
          )
        }
      >
        <RecipientChipsInput
          {...shared}
          ref={toRef}
          id="mail-compose-to"
          name="to"
          value={to}
          ariaDescribedBy="mail-compose-recipients-hint"
          errorText={errorText(badTo)}
          onChange={onChangeTo}
        />
      </ComposeRow>
      {showCc ? (
        <ComposeRow label={t('compose.cc')} htmlFor="mail-compose-cc">
          <RecipientChipsInput
            {...shared}
            ref={ccRef}
            id="mail-compose-cc"
            name="cc"
            value={cc}
            ariaDescribedBy="mail-compose-recipients-hint"
            errorText={errorText(badCc)}
            onChange={onChangeCc}
          />
        </ComposeRow>
      ) : null}
      {showBcc ? (
        <ComposeRow label={t('compose.bcc')} htmlFor="mail-compose-bcc">
          <RecipientChipsInput
            {...shared}
            ref={bccRef}
            id="mail-compose-bcc"
            name="bcc"
            value={bcc}
            ariaDescribedBy="mail-compose-bcc-hint mail-compose-recipients-hint"
            errorText={errorText(badBcc)}
            onChange={onChangeBcc}
          />
          <span id="mail-compose-bcc-hint" className="sr-only">
            {t('compose.bccHint')}
          </span>
        </ComposeRow>
      ) : null}
      <p id="mail-compose-recipients-hint" className="sr-only">
        {t('compose.recipientsHint')}
      </p>
    </>
  );
}
