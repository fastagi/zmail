import { createFileRoute, redirect } from '@tanstack/react-router';
import { z } from 'zod';
import { isOperatorFeatureEnabled } from '@/config/env';
import { PublicMailboxesPage } from '@/features/mail-operations/components/public-mailboxes-page';
import { publicMailboxStatusFilters } from '@/features/mail-operations/observability-types';

const searchSchema = z.object({
  status: z.enum(publicMailboxStatusFilters).optional().catch(undefined),
  q: z.string().trim().max(120).optional().catch(undefined),
  page: z.coerce.number().int().min(1).optional().catch(undefined),
});

export const Route = createFileRoute('/console/operations/public-mailboxes')({
  validateSearch: searchSchema,
  beforeLoad: () => {
    if (!isOperatorFeatureEnabled('mailbox')) {
      throw redirect({ to: '/console', replace: true });
    }
  },
  component: function PublicMailboxesRoute() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <PublicMailboxesPage
        search={search}
        onSearchChange={(next) => void navigate({ search: next, replace: true })}
      />
    );
  },
});
