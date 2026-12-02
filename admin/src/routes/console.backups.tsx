import { createFileRoute, redirect } from '@tanstack/react-router';
import { isFeatureEnabled } from '@/config/env';
import { BackupsPage } from '@/features/backups/components/backups-page';

export const Route = createFileRoute('/console/backups')({
  beforeLoad: () => {
    if (!isFeatureEnabled('operator')) {
      throw redirect({ to: '/console', replace: true });
    }
  },
  component: BackupsPage,
});
