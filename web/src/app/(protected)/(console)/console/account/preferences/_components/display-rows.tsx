'use client';

import type { ComponentProps } from 'react';
import { useTheme } from 'next-themes';

import { LanguageSelect } from '@/components/common/language-select';
import { SettingRow } from '@/components/common/page';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useHydrated } from '@/features/organization/hooks/use-spaces';
import { isLocaleSwitcherEnabled, useT } from '@/i18n';

/** The language Zmail is shown in. */
export function LanguageRow({
  beforeChange,
}: Pick<ComponentProps<typeof LanguageSelect>, 'beforeChange'>) {
  const t = useT('account.preferences');
  if (!isLocaleSwitcherEnabled) return null;
  return (
    <SettingRow
      title={<Label htmlFor="preference-language">{t('language')}</Label>}
      description={t('languageDescription')}
    >
      <LanguageSelect id="preference-language" beforeChange={beforeChange} />
    </SettingRow>
  );
}

/** Light, dark, or whatever the device uses. */
export function AppearanceRow() {
  const t = useT('account.preferences');
  const common = useT('common');
  const { theme, setTheme } = useTheme();
  const hydrated = useHydrated();

  return (
    <SettingRow
      title={<Label htmlFor="preference-appearance">{t('appearance')}</Label>}
      description={t('appearanceDescription')}
    >
      <Select value={hydrated ? (theme ?? 'system') : 'system'} onValueChange={setTheme}>
        <SelectTrigger id="preference-appearance" className="w-full sm:w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="system">{t('appearanceSystem')}</SelectItem>
          <SelectItem value="light">{common('themeLight')}</SelectItem>
          <SelectItem value="dark">{common('themeDark')}</SelectItem>
        </SelectContent>
      </Select>
    </SettingRow>
  );
}
