import { notFound } from 'next/navigation';

import { PageBody } from '@/components/common/page';
import { isWebFeatureEnabled } from '@/config/features';
import { DeveloperAccessRequired, DeveloperConsole } from '@/features/developer';
import { MemberFeatureGate } from '@/features/mailbox/components/member-feature-gate';

export default function DevelopersPage() {
  if (!isWebFeatureEnabled('organization') || !isWebFeatureEnabled('mailbox')) notFound();

  // Either grant opens the page; the console then shows only the tabs that grant covers.
  return (
    <PageBody>
      <MemberFeatureGate
        feature="developer"
        fallback={
          <MemberFeatureGate feature="api_keys" fallback={<DeveloperAccessRequired />}>
            <DeveloperConsole />
          </MemberFeatureGate>
        }
      >
        <DeveloperConsole />
      </MemberFeatureGate>
    </PageBody>
  );
}
