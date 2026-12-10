'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowRight, RefreshCw } from 'lucide-react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getOrganizationRoute } from '@/constants/routes';
import { AcceptOrganizationInvitationDialog } from '@/features/organization/components/accept-organization-invitation-dialog';
import { CreateOrganizationDialog } from '@/features/organization/components/create-organization-dialog';
import { TeamSetupCard } from '@/features/organization/components/team-setup-card';
import { useOrganizations } from '@/features/organization/hooks/use-organizations';
import type { OrganizationRole } from '@/features/organization/types';
import { resolveOrganizationErrorKey } from '@/features/organization/utils/organization-error';
import { takePendingInvitation } from '@/features/organization/utils/pending-invitation';
import { useT } from '@/i18n';
import { cn } from '@/utils';

/**
 * `embedded` drops the page frame and the large title, for the Organizations tab of Settings,
 * where the tab already names the section.
 */
export function OrganizationDirectory({ embedded = false }: { embedded?: boolean } = {}) {
  const t = useT('organization');
  const query = useOrganizations();
  const accepting = useSearchParams()?.get('accept') === '1';
  // An invitation link left its token in this tab (see `/invite`); read once, on the first render.
  const [pendingToken] = useState(() => (accepting ? takePendingInvitation() : null));

  return (
    <div
      className={embedded ? 'w-full' : 'mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8'}
    >
      <div
        className={cn(
          'flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between',
          embedded ? 'pb-2' : 'border-b pb-6'
        )}
      >
        <div className="space-y-1.5">
          {embedded ? null : (
            <h1 className="text-2xl font-semibold text-foreground">{t('title')}</h1>
          )}
          <p className="max-w-2xl text-sm text-muted-foreground">{t('description')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AcceptOrganizationInvitationDialog initialToken={pendingToken} />
          <CreateOrganizationDialog />
        </div>
      </div>

      <section className="pt-6" aria-labelledby="organization-list-heading">
        <h2 id="organization-list-heading" className="sr-only">
          {t('list')}
        </h2>
        {query.isPending ? <OrganizationTableSkeleton /> : null}
        {query.error ? (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" className="size-4" />
            <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
              <span>{t(resolveOrganizationErrorKey(query.error))}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                icon={<RefreshCw className="size-3.5" />}
                onClick={() => query.refetch()}
              >
                {t('retry')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        {query.data?.items.length === 0 ? <TeamSetupCard className="mx-auto max-w-xl" /> : null}
        {query.data && query.data.items.length > 0 ? (
          <div className="overflow-hidden rounded-md border bg-background">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('name')}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t('slug')}</TableHead>
                  <TableHead>{t('role')}</TableHead>
                  <TableHead className="w-12">
                    <span className="sr-only">{t('open')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.data.items.map(organization => (
                  <TableRow key={organization.id}>
                    <TableCell className="font-medium text-foreground">
                      <Link
                        href={getOrganizationRoute(organization.id)}
                        className="block rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {organization.name}
                      </Link>
                      <span className="block font-mono text-xs font-normal text-muted-foreground sm:hidden">
                        {organization.slug}
                      </span>
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs text-muted-foreground sm:table-cell">
                      {organization.slug}
                    </TableCell>
                    <TableCell>
                      <RoleBadge role={organization.role} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button asChild variant="ghost" size="sm" isIcon>
                        <Link
                          href={getOrganizationRoute(organization.id)}
                          aria-label={`${t('open')} ${organization.name}`}
                        >
                          <ArrowRight className="size-4" aria-hidden="true" />
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : null}
      </section>
    </div>
  );
}

export function RoleBadge({ role }: { role: OrganizationRole }) {
  const t = useT('organization');
  return <Badge variant={role === 'owner' ? 'default' : 'secondary'}>{t(`roles.${role}`)}</Badge>;
}

function OrganizationTableSkeleton() {
  return (
    <div className="space-y-3 rounded-md border p-4" aria-hidden="true">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
    </div>
  );
}
