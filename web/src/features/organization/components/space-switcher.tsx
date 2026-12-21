'use client';

import { lazy, Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, ChevronsUpDown, Plus, SlidersHorizontal } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ROUTES } from '@/constants/routes';
import { SpaceTile } from '@/features/organization/components/space-tile';
import type { Spaces } from '@/features/organization/hooks/use-spaces';
import type { Organization } from '@/features/organization/types';
import { rememberActiveOrganization } from '@/features/organization/utils/active-organization';
import { spaceHref } from '@/features/organization/utils/space-href';
import { useT } from '@/i18n';
import { cn } from '@/utils';

const CreateOrganizationDialog = lazy(async () => {
  const feature = await import('@/features/organization/components/create-organization-dialog');
  return { default: feature.CreateOrganizationDialog };
});

/**
 * The top of the console's sidebar: which space the console is in, and the way to another one.
 * The personal space stands apart from the teams, since nothing is shared between them.
 */
export function SpaceSwitcher({
  spaces,
  userName,
  onNavigate,
  className,
}: {
  spaces: Spaces;
  /** The signed-in person, whose initials stand for the personal space. */
  userName: string;
  /** Called once a space was chosen, to close the sheet the switcher may be in. */
  onNavigate?: () => void;
  className?: string;
}) {
  const t = useT('nav');
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const { active, personal, teams } = spaces;
  const nameOf = (space: Organization) =>
    space.kind === 'personal' ? t('space.personal') : space.name;
  const detailOf = (space: Organization) =>
    space.kind === 'personal' ? t('space.onlyYou') : t(`space.role.${space.role}`);

  const tile = (space: Organization) => (
    <SpaceTile
      name={space.kind === 'personal' ? userName : space.name}
      id={space.id}
      personal={space.kind === 'personal'}
    />
  );
  const option = (space: Organization) => (
    <DropdownMenuItem
      key={space.id}
      asChild
      onSelect={() => {
        rememberActiveOrganization(space.id);
        onNavigate?.();
      }}
      className={cn('gap-3 rounded-[10px] px-2.5 py-2', space.id === active?.id && 'bg-tray')}
    >
      <Link href={spaceHref(space)} aria-current={space.id === active?.id ? 'true' : undefined}>
        {tile(space)}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-medium">{nameOf(space)}</span>
          <span className="block truncate text-[12.5px] text-text-muted">{detailOf(space)}</span>
        </span>
        {space.id === active?.id ? <Check className="size-4 text-text-main" aria-hidden="true" /> : null}
      </Link>
    </DropdownMenuItem>
  );

  if (!active) {
    return (
      <div
        role="status"
        aria-label={t('space.loading')}
        className={cn('flex h-11 items-center gap-2.5 rounded-xl bg-tray-strong/60 px-2', className)}
      >
        <span className="size-8 rounded-[9px] bg-tray-strong" />
        <span className="h-3 w-24 rounded bg-tray-strong" />
      </div>
    );
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('space.switch', { space: nameOf(active) })}
            className={cn(
              'flex w-full min-w-0 items-center gap-2.5 rounded-xl bg-[#EAEAEC] px-2 py-1.5 text-left transition-colors focus-ring hover:bg-[#E3E3E6] dark:bg-white/[0.06] dark:hover:bg-white/[0.1]',
              className
            )}
          >
            {tile(active)}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-semibold tracking-[-0.015em] text-text-main">
                {nameOf(active)}
              </span>
              <span className="block truncate text-xs text-text-muted">
                {active.kind === 'personal' ? t('space.personalHint') : t('space.team')}
              </span>
            </span>
            <ChevronsUpDown className="size-3.5 shrink-0 text-text-muted" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80 rounded-2xl p-1.5">
          {personal ? (
            <>
              <DropdownMenuLabel className="px-2.5 text-xs font-medium text-text-muted">
                {t('space.yours')}
              </DropdownMenuLabel>
              {option(personal)}
              <DropdownMenuSeparator />
            </>
          ) : null}
          {teams.length > 0 ? (
            <>
              <DropdownMenuLabel className="px-2.5 text-xs font-medium text-text-muted">
                {t('space.teams')}
              </DropdownMenuLabel>
              {teams.map(option)}
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem
            className="h-9 gap-3 rounded-[10px] px-4 text-[13.5px]"
            onSelect={() => setCreating(true)}
          >
            <Plus className="size-4" aria-hidden="true" />
            {t('space.create')}
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="h-9 gap-3 rounded-[10px] px-4 text-[13.5px]">
            <Link href={ROUTES.CONSOLE.ACCOUNT_SPACES} onClick={onNavigate}>
              <SlidersHorizontal className="size-4" aria-hidden="true" />
              {t('space.manage')}
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {creating ? (
        <Suspense fallback={null}>
          <CreateOrganizationDialog
            open
            onOpenChange={setCreating}
            onCreated={team => {
              rememberActiveOrganization(team.id);
              onNavigate?.();
              router.push(spaceHref(team));
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
