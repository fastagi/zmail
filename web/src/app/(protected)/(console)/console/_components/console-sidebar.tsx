'use client';

import { lazy, Suspense } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, ArrowUpLeft, Bell, LogOut, Settings, UserRound } from 'lucide-react';

import { NavGroup, NavRow } from '@/components/common/nav-row';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Logo } from '@/components/ui/icons';
import { Skeleton } from '@/components/ui/skeleton';
import { isWebFeatureEnabled } from '@/config/features';
import { ROUTES } from '@/constants/routes';
import { useLogout } from '@/features/auth/hooks/use-auth';
import { SpaceSwitcher } from '@/features/organization/components/space-switcher';
import { SpaceTile } from '@/features/organization/components/space-tile';
import type { Spaces } from '@/features/organization/hooks/use-spaces';
import { spaceHref } from '@/features/organization/utils/space-href';
import { useT } from '@/i18n';
import { cn } from '@/utils';

import { isNavigationItemActive, type NavItem, type TeamNav } from './console-nav-items';
import { ConsoleSearchTrigger } from './console-shortcuts';

const PersonalNav = lazy(() => import('@/features/mailbox/components/personal-nav'));

const NotificationCenter = lazy(async () => {
  const notificationFeature =
    await import('@/features/notification/components/notification-center');
  return { default: notificationFeature.NotificationCenter };
});

export interface ConsoleSidebarProps {
  mode: 'team' | 'personal' | 'account';
  spaces: Spaces;
  team: TeamNav;
  account: readonly NavItem[];
  user: { name?: string | null; email?: string | null } | null;
  onOpenSearch: () => void;
  /** Called when a destination is chosen, so the sheet holding this menu can close. */
  onNavigate?: () => void;
}

/**
 * The console's one menu, in the sidebar and in the narrow-screen sheet. On top, the space it
 * acts in; below, that space's pages. Account settings belong to the person, not to a space, so
 * they get a menu of their own with the way back.
 */
export function ConsoleSidebar({
  mode,
  spaces,
  team,
  account,
  user,
  onOpenSearch,
  onNavigate,
}: ConsoleSidebarProps) {
  const t = useT();
  const pathname = usePathname();
  const userName = user?.name || user?.email || 'Zmail';
  const active = spaces.active;

  const row = (item: NavItem, scoped: boolean) => {
    const Icon = item.icon;
    return (
      <NavRow
        key={item.href}
        href={scoped && active ? `${item.href}?org=${active.id}` : item.href}
        active={isNavigationItemActive(pathname, item.href)}
        icon={<Icon className="size-4" strokeWidth={1.75} />}
        onClick={onNavigate}
      >
        {t(item.titleKey)}
      </NavRow>
    );
  };

  if (mode === 'account') {
    return (
      <div className="flex min-h-full flex-col gap-4">
        <Link
          href={active ? spaceHref(active) : ROUTES.CONSOLE.HOME}
          onClick={onNavigate}
          className="flex h-11 items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] font-medium text-text-subtle transition-colors focus-ring hover:bg-nav-hover hover:text-text-main"
        >
          <ArrowLeft className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="truncate">
            {t('nav.backTo', {
              space: !active || active.kind === 'personal' ? t('nav.space.personal') : active.name,
            })}
          </span>
        </Link>
        <nav aria-label={t('nav.accountHeading')}>
          <NavGroup title={t('nav.accountHeading')}>
            {account.map(item => row(item, false))}
          </NavGroup>
        </nav>
        <div className="mt-auto space-y-3">
          <p className="px-2.5 text-[12.5px] leading-[18px] text-text-muted">
            {t('nav.accountHint')}
          </p>
          <AccountFooter userName={userName} email={user?.email} onNavigate={onNavigate} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        {isWebFeatureEnabled('organization') ? (
          <SpaceSwitcher spaces={spaces} userName={userName} onNavigate={onNavigate} />
        ) : (
          <Link
            href={ROUTES.SITE.HOME}
            className="flex h-11 items-center gap-2.5 rounded-xl px-2 focus-ring"
          >
            <Logo className="size-7" />
            <span className="text-[14.5px] font-semibold tracking-[-0.02em]">Zmail</span>
          </Link>
        )}
        <ConsoleSearchTrigger
          label={t('console.search.trigger')}
          onOpen={() => {
            onNavigate?.();
            onOpenSearch();
          }}
        />
      </div>
      <nav aria-label={t('console.navigation')} className="flex flex-col gap-4">
        {mode === 'personal' && active ? (
          <Suspense fallback={null}>
            <PersonalNav organizationId={active.id} onNavigate={onNavigate} />
          </Suspense>
        ) : spaces.loading ? (
          <MenuLoading />
        ) : (
          <>
            <NavGroup>{team.main.map(item => row(item, true))}</NavGroup>
            {team.outreach.length > 0 ? (
              <NavGroup title={t('nav.groupOutreach')}>
                {team.outreach.map(item => row(item, true))}
              </NavGroup>
            ) : null}
            {team.manage.length > 0 ? (
              <NavGroup title={t('nav.groupManage')} hint={t('nav.groupManageHint')}>
                {team.manage.map(item => row(item, true))}
              </NavGroup>
            ) : null}
          </>
        )}
      </nav>
      <div className="mt-auto">
        <AccountFooter userName={userName} email={user?.email} onNavigate={onNavigate} />
      </div>
    </div>
  );
}

/** Stands in until the space is known: a team's menu and the personal one share no rows. */
function MenuLoading() {
  return (
    <div className="space-y-2 px-2.5 py-1.5" aria-hidden="true">
      {['w-24', 'w-16', 'w-28', 'w-20'].map(width => (
        <Skeleton key={width} className={cn('h-5 rounded-md', width)} />
      ))}
    </div>
  );
}

/** Who is signed in, their notifications, and their settings. */
function AccountFooter({
  userName,
  email,
  onNavigate,
}: {
  userName: string;
  email?: string | null;
  onNavigate?: () => void;
}) {
  const t = useT();
  const { mutate: logout, isPending } = useLogout();
  return (
    <div className="flex items-center gap-0.5 border-t border-divider pt-2.5">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('console.profile')}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-[10px] p-1 text-left transition-colors focus-ring hover:bg-nav-hover"
          >
            <SpaceTile name={userName} personal className="size-7 text-[11px]" />
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{userName}</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="w-56 rounded-xl p-1">
          {email ? (
            <p className="truncate px-2 py-1.5 text-xs font-medium text-text-muted">{email}</p>
          ) : null}
          <DropdownMenuItem asChild className="rounded-lg">
            <Link href={ROUTES.CONSOLE.ACCOUNT_PROFILE} onClick={onNavigate}>
              <UserRound className="size-4" aria-hidden="true" />
              {t('nav.profile')}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="rounded-lg">
            <Link href={ROUTES.SITE.HOME}>
              <ArrowUpLeft className="size-4" aria-hidden="true" />
              {t('console.returnToSite')}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="rounded-lg text-error focus:bg-destructive/10 focus:text-error"
            disabled={isPending}
            onSelect={event => {
              event.preventDefault();
              logout();
            }}
          >
            <LogOut className="size-4" aria-hidden="true" />
            {t('auth.logout')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isWebFeatureEnabled('notification') ? <ConsoleNotifications /> : null}
      <Button asChild variant="ghost" isIcon className="size-8 rounded-[9px] text-text-muted">
        <Link
          href={ROUTES.CONSOLE.ACCOUNT_PROFILE}
          aria-label={t('nav.accountSettings')}
          title={t('nav.accountSettings')}
          onClick={onNavigate}
        >
          <Settings className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </Link>
      </Button>
    </div>
  );
}

export function ConsoleNotifications() {
  const t = useT('console');
  return (
    <Suspense
      fallback={
        <Button variant="ghost" isIcon className="h-9 w-9 rounded-full" disabled>
          <Bell className="h-4 w-4 text-text-muted" />
          <span className="sr-only">{t('notifications')}</span>
        </Button>
      }
    >
      <NotificationCenter />
    </Suspense>
  );
}
