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
import { PALETTES } from '@/config/palettes';
import { useHydrated } from '@/features/organization/hooks/use-spaces';
import { usePalette } from '@/hooks/use-palette';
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

/** The colour theme, picked from small previews drawn in each theme's own colours. */
export function PaletteRow() {
  const t = useT('account.preferences');
  const { palette, setPalette } = usePalette();

  return (
    <div className="border-b border-divider py-4">
      <div id="preference-palette" className="text-sm font-medium">
        {t('palette')}
      </div>
      <p className="mt-[3px] text-[13px] leading-[19px] text-text-muted">{t('paletteDescription')}</p>
      <div role="radiogroup" aria-labelledby="preference-palette" className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {PALETTES.map(option => (
          <label key={option} className="cursor-pointer">
            <input
              type="radio"
              name="preference-palette"
              value={option}
              checked={palette === option}
              onChange={() => setPalette(option)}
              className="peer sr-only"
            />
            <span className="block border border-border-main peer-checked:border-text-main peer-checked:ring-1 peer-checked:ring-text-main peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--focus-ring) hover:border-border-strong">
              <span
                data-palette={option}
                aria-hidden="true"
                className="flex h-16 gap-2 bg-bg-canvas p-2"
              >
                <span className="flex w-1/4 shrink-0 flex-col gap-1.5">
                  <span className="h-2.5 bg-block" />
                  <span className="h-1.5 bg-nav-selected" />
                  <span className="h-1.5 bg-nav-selected" />
                </span>
                <span className="flex flex-1 flex-col gap-1.5 border border-border-main bg-bg-surface p-1.5">
                  <span className="h-1.5 w-2/3 bg-text-main" />
                  <span className="h-1.5 w-full bg-border-strong" />
                  <span className="h-1.5 w-1/3 bg-brand" />
                </span>
              </span>
              <span className="block border-t border-border-main bg-bg-surface px-2.5 py-2 text-[13px]">
                {t(`palettes.${option}`)}
              </span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
