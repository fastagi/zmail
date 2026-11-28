import { createFileRoute, redirect } from '@tanstack/react-router';
import { z } from 'zod';
import { isFeatureEnabled } from '@/config/env';
import { HttpAnomaliesPage } from '@/features/mail-operations/components/http-anomalies-page';
import { httpAnomalyStatusGroups } from '@/features/mail-operations/observability-types';

const searchSchema = z.object({
  status_group: z.enum(httpAnomalyStatusGroups).optional().catch(undefined),
  q: z.string().trim().max(120).optional().catch(undefined),
  page: z.coerce.number().int().min(1).optional().catch(undefined),
  per_page: z.coerce.number().int().min(1).max(100).optional().catch(undefined),
});

export const Route = createFileRoute('/console/operations/anomalies')({
  validateSearch: searchSchema,
  beforeLoad: () => {
    if (!isFeatureEnabled('operator')) {
      throw redirect({ to: '/console', replace: true });
    }
  },
  component: function HttpAnomaliesRoute() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <HttpAnomaliesPage
        search={search}
        onSearchChange={(next) => void navigate({ search: next, replace: true })}
      />
    );
  },
});
