'use client';

import { useState } from 'react';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLocale } from '@/hooks/use-locale';
import { localeNames, locales } from '@/i18n';

/** Chooses the language of Zmail, which reloads the page in it. */
export function LanguageSelect({
  id,
  beforeChange,
}: {
  id: string;
  /** Runs before the reload, such as remembering the choice on the account. */
  beforeChange?: (locale: (typeof locales)[number]) => Promise<void>;
}) {
  const { locale, setLocale, isPending } = useLocale();
  const [saving, setSaving] = useState(false);

  const change = async (value: string) => {
    const next = locales.find(item => item === value);
    if (!next || next === locale) return;
    setSaving(true);
    await beforeChange?.(next);
    setLocale(next);
    setSaving(false);
  };

  return (
    <Select
      value={locale}
      disabled={isPending || saving}
      onValueChange={value => void change(value)}
    >
      <SelectTrigger id={id} className="w-full sm:w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {locales.map(item => (
          <SelectItem key={item} value={item}>
            {localeNames[item]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
