'use client';

import type { RefObject } from 'react';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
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
  inline: boolean;
  suggest: (query: string, taken: readonly string[]) => RecipientSuggestion[];
  onChangeTo: (next: string) => void;
  onChangeCc: (next: string) => void;
  onChangeBcc: (next: string) => void;
  /** Whether the Bcc field is asked for; an address in it shows it anyway. */
  bccOpen: boolean;
  onOpenBcc: () => void;
}

/**
 * The To, Cc, and Bcc recipient chips of the composer, with their hint and invalid-address errors.
 * Bcc stays behind a button until it is asked for or holds an address.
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
  inline,
  suggest,
  onChangeTo,
  onChangeCc,
  onChangeBcc,
  bccOpen,
  onOpenBcc,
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
  const showBcc = bccOpen || bcc !== '';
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
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="mail-compose-cc">{t('compose.cc')}</Label>
          {showBcc ? null : (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={disabled}
              title={t('compose.addBccHint')}
              onClick={onOpenBcc}
            >
              {t('compose.addBcc')}
            </Button>
          )}
        </div>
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
      {showBcc ? (
        <div className="space-y-2">
          <Label htmlFor="mail-compose-bcc">{t('compose.bcc')}</Label>
          <RecipientChipsInput
            {...shared}
            ref={bccRef}
            id="mail-compose-bcc"
            name="bcc"
            value={bcc}
            ariaDescribedBy="mail-compose-bcc-hint"
            errorText={errorText(badBcc)}
            onChange={onChangeBcc}
          />
          <p id="mail-compose-bcc-hint" className="text-xs text-muted-foreground">
            {t('compose.bccHint')}
          </p>
        </div>
      ) : null}
    </>
  );
}
