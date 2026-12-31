import { lazy, Suspense } from 'react';

import { PageHeader } from '@/components/common/page';
import { Skeleton } from '@/components/ui/skeleton';
import { isWebFeatureEnabled } from '@/config/features';
import { getT } from '@/i18n/server';

import { AppearanceRow, LanguageRow, PaletteRow } from './_components/display-rows';

const AccountLanguageRow = lazy(async () => {
  const feature = await import('./_components/account-language-row');
  return { default: feature.AccountLanguageRow };
});

const UserSettingPanel = lazy(async () => {
  const feature = await import('@/features/setting/components/user-setting-panel');
  return { default: feature.UserSettingPanel };
});

export default async function AccountPreferencesPage() {
  const t = await getT('account.preferences');
  const settingEnabled = isWebFeatureEnabled('setting');

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div>
        {settingEnabled ? (
          <Suspense fallback={<Skeleton className="h-20 w-full" aria-hidden="true" />}>
            <AccountLanguageRow />
          </Suspense>
        ) : (
          <LanguageRow />
        )}
        <AppearanceRow />
        <PaletteRow />
        {settingEnabled ? (
          <Suspense fallback={<Skeleton className="h-20 w-full" aria-hidden="true" />}>
            <UserSettingPanel />
          </Suspense>
        ) : null}
      </div>
    </>
  );
}
