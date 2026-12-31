'use client';

import { useSetUserSetting, useUserSettings } from '@/features/setting/hooks/use-settings';

import { LanguageRow } from './display-rows';

/** The language row, which also remembers the choice on the account. */
export function AccountLanguageRow() {
  const stored = useUserSettings().data?.find(item => item.key === 'localization.locale');
  const save = useSetUserSetting();

  return (
    <LanguageRow
      beforeChange={async locale => {
        if (!stored || stored.value === locale) return;
        try {
          await save.mutateAsync({
            key: 'localization.locale',
            input: { value: locale },
            expectedVersion: stored.version,
          });
        } catch {
          // This browser still switches; the account keeps its earlier choice.
        }
      }}
    />
  );
}
