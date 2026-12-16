'use client';

import { lazy, Suspense, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LucideIcon,
  Settings,
  Home,
  Bell,
  LogOut,
  ArrowUpLeft,
  FolderOpen,
  Gauge,
  Mail,
  Send,
  FileText,
  Users,
  Megaphone,
  Code2,
  Menu,
  // fastbuild:slot web.console.nav-icons
} from 'lucide-react';

import { cn } from '@/utils';
import { Logo } from '@/components/ui/icons';
import { ROUTES } from '@/constants/routes';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { ThemeToggle } from '@/components/theme-toggle';
import { LanguageSwitcher } from '@/components/common';
import { useT, type AllTranslationKeys } from '@/i18n';
import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { isWebFeatureEnabled } from '@/config/features';
import { useChosenMemberFeatures } from '@/features/mailbox/hooks/use-mail-organization';
import { WorkspaceModeToggle } from '@/features/mailbox/components/workspace-mode-toggle';
import { useIsPersonalMode, type WorkspaceMode } from '@/features/mailbox/stores/workspace-mode';
import type { MemberFeature } from '@/features/organization/types';

import type { ConsoleNavItem } from './_components/console-mobile-nav';
import {
  ConsoleSearchTrigger,
  useConsoleShortcuts,
  type ConsoleJumpTarget,
} from './_components/console-shortcuts';

const ConsoleSearchDialog = lazy(async () => {
  const search = await import('./_components/console-search-dialog');
  return { default: search.ConsoleSearchDialog };
});

const OrganizationSwitcher = lazy(async () => {
  const organizationFeature =
    await import('@/features/organization/components/organization-switcher');
  return { default: organizationFeature.OrganizationSwitcher };
});

const AdminEntryLink = lazy(async () => {
  const adminFeature = await import('@/features/mailbox/components/admin/admin-entry-link');
  return { default: adminFeature.AdminEntryLink };
});

const ConsoleMobileNav = lazy(async () => {
  const mobileNav = await import('./_components/console-mobile-nav');
  return { default: mobileNav.ConsoleMobileNav };
});

const NotificationCenter = lazy(async () => {
  const notificationFeature =
    await import('@/features/notification/components/notification-center');
  return { default: notificationFeature.NotificationCenter };
});

interface NavItem {
  titleKey: Extract<AllTranslationKeys, `nav.${string}`>;
  href: string;
  icon: LucideIcon;
  /** Shown only to members granted this feature in the active organization. */
  feature?: MemberFeature;
  /** Kept visible in Personal Mode; all other main nav items are B2B-only. */
  personalVisible?: boolean;
  /** The letter pressed after `G` to go here; matches the console home's "Go to" tiles. */
  goKey?: string;
}

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const compactNav = isNavigationItemActive(pathname, ROUTES.CONSOLE.MAILBOXES);
  const navLabelClass = cn(
    'whitespace-nowrap',
    // Expand for hover or keyboard focus only: a link keeps DOM focus after a
    // mouse click, so `focus-within` left the rail open over the page (#80).
    compactNav &&
      'opacity-0 motion-safe:transition-opacity group-hover/rail:opacity-100 group-has-[:focus-visible]/rail:opacity-100'
  );
  // The sheet is open only for the path it was opened on, so any navigation closes it.
  const [mobileNavPath, setMobileNavPath] = useState<string | null>(null);
  const [mobileNavLoaded, setMobileNavLoaded] = useState(false);
  const mobileNavOpen = mobileNavPath === pathname;
  const mobileNavTriggerRef = useRef<HTMLButtonElement>(null);
  const t = useT();
  const user = useAuthStore.use.user();
  const { mutate: logout, isPending: isLoggingOut } = useLogout();
  const organizationEnabled = isWebFeatureEnabled('organization');
  const notificationEnabled = isWebFeatureEnabled('notification');
  const assetEnabled = isWebFeatureEnabled('asset');
  const usageEnabled = isWebFeatureEnabled('usage');
  const isPersonalMode = useIsPersonalMode();
  // Until the active organization's grants are known every entry shows; the pages gate themselves.
  const memberFeatures = useChosenMemberFeatures(
    organizationEnabled && isWebFeatureEnabled('mailbox')
  );

  const allMainNavItems: NavItem[] = [
    {
      titleKey: 'nav.console',
      href: ROUTES.CONSOLE.HOME,
      icon: Home,
    },
    // Organizations are managed under Settings and switched from the header, not listed here.
    ...(assetEnabled
      ? [
          {
            titleKey: 'nav.assets' as const,
            href: ROUTES.CONSOLE.ASSETS,
            icon: FolderOpen,
          },
        ]
      : []),
    ...(usageEnabled
      ? [
          {
            titleKey: 'nav.usage' as const,
            href: ROUTES.CONSOLE.USAGE,
            icon: Gauge,
          },
        ]
      : []),
    ...(isWebFeatureEnabled('mailbox')
      ? [
          {
            titleKey: 'nav.emails' as const,
            href: ROUTES.CONSOLE.EMAILS,
            goKey: 'E',
            icon: Send,
          },
          {
            titleKey: 'nav.mailboxes' as const,
            href: ROUTES.CONSOLE.MAILBOXES,
            goKey: 'M',
            icon: Mail,
            personalVisible: true,
          },
          {
            titleKey: 'nav.mailBroadcasts' as const,
            href: ROUTES.CONSOLE.MAIL_BROADCASTS,
            goKey: 'B',
            icon: Megaphone,
            feature: 'broadcasts' as const,
          },
          {
            titleKey: 'nav.mailContacts' as const,
            href: ROUTES.CONSOLE.MAIL_CONTACTS,
            goKey: 'C',
            icon: Users,
            feature: 'contacts' as const,
          },
          {
            titleKey: 'nav.mailTemplates' as const,
            href: ROUTES.CONSOLE.MAIL_TEMPLATES,
            goKey: 'T',
            icon: FileText,
            feature: 'templates' as const,
          },
          {
            titleKey: 'nav.developers' as const,
            href: ROUTES.CONSOLE.DEVELOPERS,
            icon: Code2,
            feature: 'developer' as const,
          },
        ]
      : []),
    // fastbuild:slot web.console.nav
  ];
  const mainNavItems = allMainNavItems.filter(item => {
    if (isPersonalMode) {
      return Boolean(item.personalVisible);
    }
    return !item.feature || !memberFeatures || memberFeatures[item.feature];
  });

  const secondaryNavItems: NavItem[] = [
    {
      titleKey: 'nav.settings',
      href: ROUTES.CONSOLE.SETTINGS,
      icon: Settings,
      goKey: 'K',
    },
  ];

  const toMobileItem = (item: NavItem): ConsoleNavItem => ({
    ...item,
    active: isNavigationItemActive(pathname, item.href),
  });
  const workspaceModeLabels = {
    personal: t('common.workspaceMode.personal'),
    work: t('common.workspaceMode.work'),
  };
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoaded, setSearchLoaded] = useState(false);
  const openSearch = () => {
    setSearchLoaded(true);
    setSearchOpen(true);
  };
  const jumpTargets: ConsoleJumpTarget[] = [...mainNavItems, ...secondaryNavItems].map(item => ({
    href: item.href,
    label: t(item.titleKey),
    key: item.goKey,
  }));
  // The inbox owns ⌘K and single-letter keys, so the console keyboard stays off there.
  useConsoleShortcuts({
    enabled: !compactNav,
    targets: jumpTargets,
    onOpenSearch: openSearch,
    onGo: href => router.push(href),
  });
  const handleWorkspaceModeChange = (mode: WorkspaceMode) => {
    if (mode === 'personal' && !isNavigationItemActive(pathname, ROUTES.CONSOLE.MAILBOXES)) {
      router.push(ROUTES.CONSOLE.MAILBOXES);
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-tray text-text-main">
      {/* Fixed Header */}
      <header className="z-50 flex h-14 shrink-0 items-center justify-between px-3 md:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          <Button
            ref={mobileNavTriggerRef}
            variant="ghost"
            isIcon
            className="-ml-2 h-9 w-9 md:hidden"
            aria-expanded={mobileNavOpen}
            aria-controls={mobileNavOpen ? 'console-mobile-nav' : undefined}
            aria-haspopup="dialog"
            onClick={() => {
              setMobileNavLoaded(true);
              setMobileNavPath(pathname);
            }}
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
            <span className="sr-only">{t('console.openNavigation')}</span>
          </Button>
          <Link href={ROUTES.SITE.HOME} className="flex items-center gap-2.5 group">
            <Logo className="h-7 w-7 text-primary transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105 group-active:scale-95" />
            <span className="hidden text-[14.5px] font-semibold tracking-[-0.02em] sm:inline">Zmail</span>
          </Link>
          <span aria-hidden="true" className="hidden h-4 w-px bg-[#DCDCE0] sm:block dark:bg-white/10" />
          {organizationEnabled ? (
            <Suspense
              fallback={<div className="h-8 w-9 rounded-md border bg-muted" aria-hidden="true" />}
            >
              <OrganizationSwitcher />
            </Suspense>
          ) : null}
          {!isPersonalMode && organizationEnabled && isWebFeatureEnabled('mailbox') ? (
            <Suspense fallback={null}>
              <AdminEntryLink />
            </Suspense>
          ) : null}
          {isPersonalMode && compactNav ? (
            <WorkspaceModeToggle
              size="sm"
              className="hidden sm:inline-flex"
              ariaLabel={t('common.workspaceMode.label')}
              labels={workspaceModeLabels}
            />
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {!compactNav ? (
            <ConsoleSearchTrigger
              label={t('console.search.trigger')}
              onOpen={openSearch}
              className="mr-1 hidden lg:flex"
            />
          ) : null}
          <div className="hidden sm:block">
            <LanguageSwitcher />
          </div>
          <ThemeToggle />

          {notificationEnabled ? (
            <Suspense
              fallback={
                <Button variant="ghost" isIcon className="h-9 w-9 rounded-full" disabled>
                  <Bell className="h-4 w-4 text-text-muted" />
                  <span className="sr-only">{t('console.notifications')}</span>
                </Button>
              }
            >
              <NotificationCenter />
            </Suspense>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                isIcon
                noScale
                className="h-8 w-8 rounded-full overflow-hidden shadow-[0_0_0_1px_var(--edge-field)] hover:shadow-[0_0_0_1px_var(--edge-field-hover)] transition-shadow"
              >
                <Avatar className="h-full w-full">
                  <AvatarFallback aria-hidden="true" className="bg-bg-surface text-[11px] font-semibold text-text-main">
                    {(user?.name || user?.email || 'ZM')
                      .split(/[\s@._-]+/)
                      .filter(Boolean)
                      .map(part => part[0])
                      .join('')
                      .slice(0, 2)
                      .toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <span className="sr-only">{t('console.profile')}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 rounded-xl p-1">
              <div className="px-2 py-1.5 text-xs font-medium text-text-muted truncate">
                {user?.name || user?.email || t('nav.profile')}
              </div>
              <DropdownMenuItem asChild className="rounded-lg cursor-pointer">
                <Link href={`${ROUTES.CONSOLE.SETTINGS}?tab=profile`}>{t('nav.profile')}</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild className="rounded-lg cursor-pointer">
                <Link href={ROUTES.CONSOLE.SETTINGS}>{t('nav.settings')}</Link>
              </DropdownMenuItem>
              <div className="-mx-1 my-1 h-px bg-divider" />
              <DropdownMenuItem
                className="rounded-lg cursor-pointer text-error focus:bg-destructive/10"
                onSelect={event => {
                  event.preventDefault();
                  logout();
                }}
                disabled={isLoggingOut}
              >
                <div className="flex w-full items-center">
                  <LogOut className="mr-2 h-4 w-4" />
                  <span>{t('auth.logout')}</span>
                </div>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {searchLoaded ? (
        <Suspense fallback={null}>
          <ConsoleSearchDialog
            open={searchOpen}
            onOpenChange={setSearchOpen}
            targets={jumpTargets}
            onGo={href => router.push(href)}
          />
        </Suspense>
      ) : null}

      {mobileNavLoaded ? (
        <Suspense fallback={null}>
          <ConsoleMobileNav
            open={mobileNavOpen}
            onOpenChange={open => setMobileNavPath(open ? pathname : null)}
            mainItems={mainNavItems.map(toMobileItem)}
            secondaryItems={secondaryNavItems.map(toMobileItem)}
            returnHref={ROUTES.SITE.HOME}
            triggerRef={mobileNavTriggerRef}
            onWorkspaceModeChange={handleWorkspaceModeChange}
          />
        </Suspense>
      ) : null}

      {/* Body: Sidebar + Main Content */}
      <div className="flex h-0 grow overflow-hidden">
        {/* Fixed Sidebar */}
        <div className={cn('relative hidden shrink-0 md:block', compactNav ? 'w-14' : 'w-[220px]')}>
          <aside
            data-compact={compactNav}
            className={cn(
              'absolute inset-y-0 left-0 z-40 flex flex-col overflow-hidden bg-tray',
              compactNav
                ? 'group/rail w-14 rounded-r-2xl motion-safe:transition-[width,box-shadow] motion-safe:duration-300 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)] hover:w-[220px] hover:shadow-popover has-[:focus-visible]:w-[220px] has-[:focus-visible]:shadow-popover'
                : 'w-full'
            )}
          >
            <div className="flex flex-1 flex-col overflow-x-hidden overflow-y-auto py-2">
              {!compactNav ? (
                <div className="px-2.5 pb-3.5">
                  <WorkspaceModeToggle
                    size="sm"
                    className="w-full"
                    ariaLabel={t('common.workspaceMode.label')}
                    labels={workspaceModeLabels}
                    onChange={handleWorkspaceModeChange}
                  />
                </div>
              ) : null}
              <nav className="grid items-start gap-px px-2.5 text-sm">
                {mainNavItems.map(item => {
                  const IconComponent = item.icon;
                  const isActive = isNavigationItemActive(pathname, item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={compactNav ? t(item.titleKey) : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(
                        'group flex h-8 items-center gap-2.5 rounded-[10px] px-2.5 text-[13.5px] transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]',
                        isActive
                          ? 'bg-nav-selected font-medium text-text-main shadow-pill'
                          : 'text-text-muted hover:bg-nav-hover hover:text-text-main'
                      )}
                    >
                      <IconComponent className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span className={navLabelClass}>{t(item.titleKey)}</span>
                    </Link>
                  );
                })}
              </nav>
            </div>
            <div className={cn('mt-auto', compactNav ? 'p-2' : 'p-4')}>
              <nav className="grid items-start gap-0.5 text-sm">
                {secondaryNavItems.map(item => {
                  const IconComponent = item.icon;
                  const isActive = isNavigationItemActive(pathname, item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={compactNav ? t(item.titleKey) : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(
                        'flex h-8 items-center gap-2.5 rounded-[10px] px-2.5 text-[13.5px] transition-[background-color,color,box-shadow] duration-150',
                        isActive
                          ? 'bg-nav-selected font-medium text-text-main shadow-pill'
                          : 'text-text-muted hover:bg-nav-hover hover:text-text-main'
                      )}
                    >
                      <IconComponent className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span className={navLabelClass}>{t(item.titleKey)}</span>
                    </Link>
                  );
                })}
              </nav>
              <Link
                href={ROUTES.SITE.HOME}
                className="flex h-8 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
              >
                {compactNav && <ArrowUpLeft className="mx-3 size-4 shrink-0" aria-hidden="true" />}
                <span className={navLabelClass}>{t('console.returnToSite')}</span>
              </Link>
            </div>
          </aside>
        </div>

        {/* Scrollable Main Content */}
        <main
          key={pathname}
          className="animate-enter mb-2 mr-2 h-[calc(100%-0.5rem)] min-w-0 w-full overflow-y-auto rounded-2xl bg-bg-surface shadow-card max-md:mx-2"
        >
          {children}
        </main>
      </div>
    </div>
  );
}

function isNavigationItemActive(pathname: string, href: string): boolean {
  // An organization's pages are part of Settings, where organizations are managed.
  if (href === ROUTES.CONSOLE.SETTINGS && pathname.startsWith(`${ROUTES.CONSOLE.ORGANIZATIONS}`)) {
    return true;
  }
  return pathname === href || (href !== ROUTES.CONSOLE.HOME && pathname.startsWith(`${href}/`));
}
