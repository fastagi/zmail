'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, Plus, RefreshCw } from 'lucide-react';

import { PageHeader, PageNote, SettingRow } from '@/components/common/page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/constants/routes';
import { useCurrentUser } from '@/features/auth/store/auth-store';
import { AcceptOrganizationInvitationDialog } from '@/features/organization/components/accept-organization-invitation-dialog';
import { CreateOrganizationDialog } from '@/features/organization/components/create-organization-dialog';
import { RoleBadge } from '@/features/organization/components/role-badge';
import { SpaceTile } from '@/features/organization/components/space-tile';
import { useOrganizations } from '@/features/organization/hooks/use-organizations';
import { useHydrated } from '@/features/organization/hooks/use-spaces';
import type { Organization } from '@/features/organization/types';
import {
  readStartOrganization,
  rememberActiveOrganization,
  writeStartOrganization,
} from '@/features/organization/utils/active-organization';
import { resolveOrganizationErrorKey } from '@/features/organization/utils/organization-error';
import { takePendingInvitation } from '@/features/organization/utils/pending-invitation';
import { spaceHref } from '@/features/organization/utils/space-href';
import { LeaveTeamDialog } from '@/features/organization/components/leave-team-dialog';
import { useT } from '@/i18n';

const LAST_USED = 'last';

/** The caller's spaces: opening, managing and leaving them, joining or creating a team. */
export function AccountSpaces() {
  const t = useT('account.spaces');
  const organization = useT('organization');
  const router = useRouter();
  const hydrated = useHydrated();
  const query = useOrganizations();
  const [creating, setCreating] = useState(false);
  const [leaving, setLeaving] = useState<Organization | null>(null);
  // Neither the cached list nor this browser's storage is known to the server's render.
  const items = hydrated ? query.data?.items : undefined;
  const personal = items?.find(item => item.kind === 'personal');
  const teams = items?.filter(item => item.kind !== 'personal') ?? [];

  return (
    <>
      <PageHeader title={t('title')} description={t('description')}>
        {hydrated ? <AcceptInvitation /> : null}
        <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
          {t('create')}
        </Button>
      </PageHeader>

      {hydrated && query.error ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" className="size-4" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{organization(resolveOrganizationErrorKey(query.error))}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              icon={<RefreshCw className="size-3.5" />}
              onClick={() => query.refetch()}
            >
              {organization('retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {items ? (
        <>
          <ul aria-label={t('list')}>
            {personal ? <PersonalRow space={personal} /> : null}
            {teams.map(team => (
              <SpaceRow
                key={team.id}
                space={team}
                name={team.name}
                detail={<span className="font-mono text-xs">{team.slug}</span>}
                tile={<SpaceTile name={team.name} className="size-9" />}
                badge={<RoleBadge role={team.role} />}
              >
                {team.role === 'owner' ? null : (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('leaveNamed', { name: team.name })}
                    onClick={() => setLeaving(team)}
                  >
                    {t('leave')}
                  </Button>
                )}
                {team.role === 'member' ? null : (
                  <Button asChild variant="outline" size="sm">
                    <Link
                      href={`${ROUTES.CONSOLE.ADMIN_SETTINGS}?org=${team.id}`}
                      aria-label={t('manageNamed', { name: team.name })}
                    >
                      {t('manage')}
                    </Link>
                  </Button>
                )}
              </SpaceRow>
            ))}
          </ul>
          {teams.length === 0 ? <PageNote>{t('noTeams')}</PageNote> : null}
          {items.length > 0 ? <StartSpace spaces={items} /> : null}
          {teams.length > 0 ? <PageNote>{t('note')}</PageNote> : null}
        </>
      ) : query.error ? null : (
        <div className="space-y-3" aria-hidden="true">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      )}

      {creating ? (
        <CreateOrganizationDialog
          open
          onOpenChange={setCreating}
          onCreated={team => {
            rememberActiveOrganization(team.id);
            router.push(spaceHref(team));
          }}
        />
      ) : null}
      {leaving ? (
        <LeaveTeamDialog
          organizationId={leaving.id}
          name={leaving.name}
          open
          onClose={() => setLeaving(null)}
        />
      ) : null}
    </>
  );
}

/** Mounted in the browser only, so the token an invitation link left here is read once. */
function AcceptInvitation() {
  const accepting = useSearchParams()?.get('accept') === '1';
  const [pendingToken] = useState(() => (accepting ? takePendingInvitation() : null));
  return <AcceptOrganizationInvitationDialog initialToken={pendingToken} />;
}

function PersonalRow({ space }: { space: Organization }) {
  const t = useT('account.spaces');
  const nav = useT('nav.space');
  const user = useCurrentUser();
  return (
    <SpaceRow
      space={space}
      name={nav('personal')}
      detail={user?.email}
      tile={
        <SpaceTile
          name={user?.name || user?.email || nav('personal')}
          personal
          className="size-9"
        />
      }
      badge={<Badge variant="secondary">{t('onlyYou')}</Badge>}
    />
  );
}

function SpaceRow({
  space,
  name,
  detail,
  tile,
  badge,
  children,
}: {
  space: Organization;
  name: string;
  detail?: ReactNode;
  tile: ReactNode;
  badge: ReactNode;
  /** What else can be done with the space, before opening it. */
  children?: ReactNode;
}) {
  const t = useT('account.spaces');
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-dashed border-border-main py-3.5">
      {tile}
      <div className="min-w-0 flex-1 basis-40">
        <p className="truncate text-sm font-medium text-text-main">{name}</p>
        {detail ? <p className="truncate text-[13px] text-text-muted">{detail}</p> : null}
      </div>
      {badge}
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-end">
        {children}
        <Button asChild variant="outline" size="sm">
          <Link href={spaceHref(space)} aria-label={t('openNamed', { name })}>
            {t('open')}
          </Link>
        </Button>
      </div>
    </li>
  );
}

/** Which space Zmail opens in, kept in this browser. */
function StartSpace({ spaces }: { spaces: readonly Organization[] }) {
  const t = useT('account.spaces');
  const nav = useT('nav.space');
  const [startId, setStartId] = useState(readStartOrganization);
  // A space the caller has left no longer counts as chosen.
  const value = spaces.some(space => space.id === startId) ? String(startId) : LAST_USED;

  return (
    <SettingRow
      title={<Label htmlFor="start-space">{t('startTitle')}</Label>}
      description={t('startDescription')}
    >
      <Select
        value={value}
        onValueChange={next => {
          const id = next === LAST_USED ? null : Number(next);
          writeStartOrganization(id);
          setStartId(id);
        }}
      >
        <SelectTrigger id="start-space" className="w-full sm:w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={LAST_USED}>{t('startLast')}</SelectItem>
          {spaces.map(space => (
            <SelectItem key={space.id} value={String(space.id)}>
              {space.kind === 'personal' ? nav('personal') : space.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingRow>
  );
}
