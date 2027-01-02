'use client';

import type { ComponentProps } from 'react';
import { Check } from 'lucide-react';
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
import { PALETTES, type Palette } from '@/config/palettes';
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
    <div className="border-b border-dashed border-border-main py-4">
      <div id="preference-palette" className="text-sm font-medium text-text-main">
        {t('palette')}
      </div>
      <p className="mt-[3px] text-[13px] leading-[19px] text-text-muted">
        {t('paletteDescription')}
      </p>
      <div
        role="radiogroup"
        aria-labelledby="preference-palette"
        className="mt-3.5 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border-main bg-border-main sm:grid-cols-3 lg:grid-cols-6"
      >
        {PALETTES.map(option => (
          <label key={option} className="group relative flex cursor-pointer flex-col bg-bg-surface">
            <input
              type="radio"
              name="preference-palette"
              value={option}
              checked={palette === option}
              onChange={() => setPalette(option)}
              className="peer sr-only"
            />
            <PalettePreview palette={option} />
            <span className="flex h-9 items-center justify-between gap-2 border-t border-border-main px-2.5 text-[13px] text-text-subtle transition-colors group-hover:bg-row-hover group-hover:text-text-main group-has-checked:bg-block group-has-checked:font-medium group-has-checked:text-block-ink">
              {t(`palettes.${option}`)}
              <Check className="hidden size-3.5 group-has-checked:block" aria-hidden="true" />
            </span>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-(--focus-ring)"
            />
          </label>
        ))}
      </div>
    </div>
  );
}

/** A small inbox in the theme's own colours and corners, whichever theme is in use. */
function PalettePreview({ palette }: { palette: Palette }) {
  return (
    <span data-palette={palette} aria-hidden="true" className="flex h-[72px] bg-bg-canvas">
      <span className="flex w-2/5 shrink-0 flex-col gap-1.5 border-r border-border-main p-2">
        <span className="h-2.5 rounded-sm bg-block" />
        <span className="h-1 w-3/4 bg-border-strong" />
        <span className="h-1 w-1/2 bg-border-strong" />
      </span>
      <span className="flex flex-1 flex-col bg-bg-surface">
        <span className="flex flex-1 items-center border-b border-border-main px-2">
          <span className="h-1 w-3/4 bg-text-main" />
        </span>
        <span className="flex flex-1 items-center border-b border-border-main bg-row-selected px-2">
          <span className="h-1 w-1/2 bg-brand" />
        </span>
        <span className="flex flex-1 items-center px-2">
          <span className="h-1 w-2/3 bg-border-strong" />
        </span>
      </span>
    </span>
  );
}
