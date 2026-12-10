'use client';

import type { RefObject } from 'react';

import { Label } from '@/components/ui/label';
import { RecipientChipsInput } from '@/features/mailbox/components/recipient-chips-input';
import type { RecipientSuggestion } from '@/features/mailbox/utils/recipient-suggestions';
import { useT } from '@/i18n';

interface ComposeRecipientFieldsProps {
  toRef: RefObject<HTMLTextAreaElement | null>;
  ccRef: RefObject<HTMLTextAreaElement | null>;
  to: string;
  cc: string;
  badTo: readonly string[];
  badCc: readonly string[];
  disabled: boolean;
  inline: boolean;
  suggest: (query: string, taken: readonly string[]) => RecipientSuggestion[];
  onChangeTo: (next: string) => void;
  onChangeCc: (next: string) => void;
}

/** The To and Cc recipient chips of the composer, with their hint and invalid-address errors. */
export function ComposeRecipientFields({
  toRef,
  ccRef,
  to,
  cc,
  badTo,
  badCc,
  disabled,
  inline,
  suggest,
  onChangeTo,
  onChangeCc,
}: ComposeRecipientFieldsProps) {
  const t = useT('mailbox');
  const shared = {
    disabled,
    className: inline ? 'min-h-10' : undefined,
    suggest,
    suggestionsLabel: t('compose.recipientSuggestions'),
    removeLabel: (address: string) => t('compose.removeRecipient', { address }),
    invalidChipLabel: (address: string) => t('compose.invalidRecipientChip', { address }),
  };
  const errorText = (bad: readonly string[]) =>
    bad.length > 0 ? t('compose.invalidRecipients', { addresses: bad.join(', ') }) : undefined;

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="mail-compose-to">{t('compose.to')}</Label>
        <RecipientChipsInput
          {...shared}
          ref={toRef}
          id="mail-compose-to"
          name="to"
          value={to}
          placeholder={t('compose.toPlaceholder')}
          ariaDescribedBy="mail-compose-recipients-hint"
          errorText={errorText(badTo)}
          onChange={onChangeTo}
        />
        <p id="mail-compose-recipients-hint" className="text-xs text-muted-foreground">
          {t('compose.recipientsHint')}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="mail-compose-cc">{t('compose.cc')}</Label>
        <RecipientChipsInput
          {...shared}
          ref={ccRef}
          id="mail-compose-cc"
          name="cc"
          value={cc}
          errorText={errorText(badCc)}
          onChange={onChangeCc}
        />
      </div>
    </>
  );
}
