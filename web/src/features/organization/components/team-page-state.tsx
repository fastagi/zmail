'use client';

import type { ReactNode } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

import { PageHeader } from '@/components/common/page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useOrganizationContext } from '@/features/organization/hooks/use-organizations';
import type { OrganizationContext } from '@/features/organization/types';
import { resolveOrganizationErrorKey } from '@/features/organization/utils/organization-error';
import { useT } from '@/i18n';

/** Loads the team a management page acts in; its content starts afresh in another team. */
export function TeamContext({
  organizationId,
  title,
  children,
}: {
  organizationId: number;
  /** Shown while the team is loading or could not be loaded. */
  title: string;
  children: (context: OrganizationContext) => ReactNode;
}) {
  const query = useOrganizationContext(organizationId);
  if (query.data)
    return (
      <div key={query.data.organization_id} className="contents">
        {children(query.data)}
      </div>
    );
  return (
    <>
      <PageHeader title={title} />
      {query.isPending ? (
        <TeamPageSkeleton />
      ) : (
        <TeamError error={query.error} onRetry={() => query.refetch()} />
      )}
    </>
  );
}

export function TeamError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useT('organization');
  return (
    <Alert variant="destructive">
      <AlertCircle aria-hidden="true" className="size-4" />
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>{t(resolveOrganizationErrorKey(error))}</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          icon={<RefreshCw className="size-3.5" />}
          onClick={onRetry}
        >
          {t('retry')}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export function TeamPageSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}
