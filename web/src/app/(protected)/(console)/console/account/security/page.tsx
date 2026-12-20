import Link from 'next/link';

import { PageHeader, SettingRow } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { isWebFeatureEnabled } from '@/config/features';
import { ROUTES } from '@/constants/routes';
import { AccountSecurityPanel } from '@/features/auth/components/account-security-panel';
import { TwoFactorPanel } from '@/features/auth/components/two-factor-panel';
import { getT } from '@/i18n/server';

export default async function AccountSecurityPage() {
  const t = await getT('account.security');
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div>
        <AccountSecurityPanel />
        <TwoFactorPanel />
        {isWebFeatureEnabled('mailbox') ? (
          <SettingRow title={t('apiKeys')} description={t('apiKeysDescription')}>
            <Button asChild variant="outline">
              <Link href={`${ROUTES.CONSOLE.DEVELOPERS}?tab=api-keys`}>{t('manageApiKeys')}</Link>
            </Button>
          </SettingRow>
        ) : null}
      </div>
    </>
  );
}
