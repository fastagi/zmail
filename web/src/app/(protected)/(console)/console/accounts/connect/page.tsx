import { Suspense } from 'react';

import { PageBody } from '@/components/common/page';
import { ConnectAccountPage } from '@/features/mailbox/components/accounts/connect-account-page';

export default function ConsoleConnectAccountPage() {
  return (
    <PageBody className="max-w-[808px]">
      <Suspense fallback={null}>
        <ConnectAccountPage />
      </Suspense>
    </PageBody>
  );
}
