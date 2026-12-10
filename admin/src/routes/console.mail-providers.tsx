import { createFileRoute, redirect } from '@tanstack/react-router';
import { isOperatorFeatureEnabled } from '@/config/env';
import { MailProvidersPage } from '@/features/mail-providers/components/mail-providers-page';

export const Route = createFileRoute('/console/mail-providers')({
  beforeLoad: () => {
    if (!isOperatorFeatureEnabled('mailbox')) {
      throw redirect({ to: '/console', replace: true });
    }
  },
  component: MailProvidersPage,
});
