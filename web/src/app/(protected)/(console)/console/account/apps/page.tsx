import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/common/page';
import { isWebFeatureEnabled } from '@/config/features';
import { LazyMailClientsTab } from '@/features/mailbox/components/mail-clients-tab-lazy';
import { getT } from '@/i18n/server';

export default async function AccountAppsPage() {
  if (!isWebFeatureEnabled('organization') || !isWebFeatureEnabled('mailbox')) notFound();
  const t = await getT('account.apps');
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <LazyMailClientsTab />
    </>
  );
}
