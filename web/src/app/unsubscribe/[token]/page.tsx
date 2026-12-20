import { notFound } from 'next/navigation';

import { EntryFrame, entryMainClassName } from '@/components/features/site/entry-frame';
import { isWebFeatureEnabled } from '@/config/features';
import { UnsubscribePanel } from '@/features/mailbox/components/unsubscribe-panel';

export const metadata = { robots: { index: false, follow: false } };

interface PageProps {
  params: Promise<{ token: string }>;
}

/**
 * The page an unsubscribe link opens. It shows nothing about the address or the sender, and
 * unsubscribes only when the recipient confirms, so link scanners that open pages do not.
 */
export default async function UnsubscribePage({ params }: PageProps) {
  if (!isWebFeatureEnabled('mailbox')) notFound();
  const { token } = await params;
  return (
    <EntryFrame>
      <main className={entryMainClassName}>
        <UnsubscribePanel token={token} />
      </main>
    </EntryFrame>
  );
}
