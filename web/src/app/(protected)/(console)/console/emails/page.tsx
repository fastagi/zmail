import { notFound } from 'next/navigation';

import { isWebFeatureEnabled } from '@/config/features';
import { EmailLog } from '@/features/mailbox/components/email-log';
import { parseEmailLogView } from '@/features/mailbox/utils/email-log-view';

interface EmailsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function EmailsPage({ searchParams }: EmailsPageProps) {
  if (!isWebFeatureEnabled('mailbox')) notFound();
  // The filters live in the query string, so a reload opens the same list.
  return <EmailLog initialView={parseEmailLogView(await searchParams)} />;
}
