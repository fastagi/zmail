import { notFound } from 'next/navigation';

import { PageBody } from '@/components/common/page';
import { isWebFeatureEnabled } from '@/config/features';
import { MailContacts } from '@/features/mailbox/components/mail-contacts';
import { MemberFeatureGate } from '@/features/mailbox/components/member-feature-gate';

export default function MailContactsPage() {
  if (!isWebFeatureEnabled('mailbox')) notFound();

  return (
    <PageBody>
      <MemberFeatureGate feature="contacts">
        <MailContacts />
      </MemberFeatureGate>
    </PageBody>
  );
}
