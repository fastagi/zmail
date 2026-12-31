'use client';

import dynamic from 'next/dynamic';

import { PageBody } from '@/components/common/page';
import { Skeleton } from '@/components/ui/skeleton';

/** Loaded after the console shell, so the mail hooks stay out of the home page's first load. */
export const LazyTeamOverview = dynamic(
  () => import('@/features/mailbox/components/team-overview').then(feature => feature.TeamOverview),
  {
    ssr: false,
    loading: () => (
      <PageBody>
        <div className="space-y-4" aria-hidden="true">
          <Skeleton className="h-14 w-full max-w-md" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-56 w-full" />
        </div>
      </PageBody>
    ),
  }
);
