import { notFound } from 'next/navigation';

import { PageBody } from '@/components/common/page';
import { isWebFeatureEnabled } from '@/config/features';
import { MailTemplates } from '@/features/mailbox/components/mail-templates';
import { MemberFeatureGate } from '@/features/mailbox/components/member-feature-gate';

export default function MailTemplatesPage() {
  if (!isWebFeatureEnabled('mailbox')) notFound();

  return (
    <PageBody>
      <MemberFeatureGate feature="templates">
        <MailTemplates />
      </MemberFeatureGate>
    </PageBody>
  );
}
