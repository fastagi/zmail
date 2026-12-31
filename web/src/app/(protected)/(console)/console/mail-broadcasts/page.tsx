import { notFound } from 'next/navigation';

import { PageBody } from '@/components/common/page';
import { isWebFeatureEnabled } from '@/config/features';
import { MailBroadcasts } from '@/features/mailbox/components/mail-broadcasts';
import { MemberFeatureGate } from '@/features/mailbox/components/member-feature-gate';

export default function MailBroadcastsPage() {
  if (!isWebFeatureEnabled('mailbox')) notFound();

  return (
    <PageBody>
      <MemberFeatureGate feature="broadcasts">
        <MailBroadcasts />
      </MemberFeatureGate>
    </PageBody>
  );
}
