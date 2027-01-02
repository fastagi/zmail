'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ComposeRow } from '@/features/mailbox/components/compose-row';
import type { Mailbox } from '@/features/mailbox/types';
import { useT } from '@/i18n';

export type ComposeSender = Pick<Mailbox, 'id' | 'address'>;

/** The sending address: a picker over several mailboxes, plain text when there is only one. */
export function ComposeFromRow({
  from,
  options,
  disabled,
  onChange,
}: {
  from: ComposeSender;
  options?: readonly ComposeSender[];
  disabled: boolean;
  onChange: (mailboxId: number) => void;
}) {
  const t = useT('mailbox');
  if (!options || options.length < 2) {
    return (
      <ComposeRow label={t('compose.from')}>
        <p className="truncate py-2.5 text-base leading-5 text-text-main md:text-[13.5px]">
          {from.address}
        </p>
      </ComposeRow>
    );
  }
  return (
    <ComposeRow label={t('compose.from')} htmlFor="mail-compose-from">
      <Select
        value={String(from.id)}
        disabled={disabled}
        onValueChange={value => onChange(Number(value))}
      >
        <SelectTrigger
          id="mail-compose-from"
          variant="ghost"
          className="-ml-2 max-w-full px-2 data-[size=default]:h-10"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(option => (
            <SelectItem key={option.id} value={String(option.id)}>
              {option.address}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </ComposeRow>
  );
}
