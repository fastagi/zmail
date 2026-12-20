import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/common/page';
import { isWebFeatureEnabled } from '@/config/features';
import { NotificationSettingsTab } from '@/features/notification/components/notification-settings-tab';
import { getT } from '@/i18n/server';

export default async function AccountNotificationsPage() {
  if (!isWebFeatureEnabled('notification')) notFound();
  const t = await getT('account.notifications');
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <NotificationSettingsTab />
    </>
  );
}
