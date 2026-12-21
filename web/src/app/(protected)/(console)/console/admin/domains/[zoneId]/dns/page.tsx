import { notFound } from 'next/navigation';

import { PageBody } from '@/components/common/page';
import { isWebFeatureEnabled } from '@/config/features';
import { MailDnsRecordsPage } from '@/features/mailbox/components/mail-dns-records';

interface MailZoneDnsPageProps {
  params: Promise<{ zoneId: string }>;
}

const zoneIdPattern = /^[1-9]\d{0,15}$/u;

export default async function MailZoneDnsPage({ params }: MailZoneDnsPageProps) {
  if (!isWebFeatureEnabled('mailbox')) notFound();
  const { zoneId } = await params;
  const id = Number(zoneId);
  if (!zoneIdPattern.test(zoneId) || !Number.isSafeInteger(id)) notFound();

  return (
    <PageBody>
      <MailDnsRecordsPage zoneId={id} />
    </PageBody>
  );
}
