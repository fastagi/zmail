'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  Menu,
  // fastbuild:slot web.console.nav-icons
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { isWebFeatureEnabled } from '@/config/features';
import { ROUTES } from '@/constants/routes';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { useChosenMemberFeatures } from '@/features/mailbox/hooks/use-mail-organization';
import { openInboxSearch } from '@/features/mailbox/open-search';
import { useEnsurePersonalSpace, useSpaces } from '@/features/organization/hooks/use-spaces';
import { useT } from '@/i18n';

import {
  accountNavItems,
  isAccountPath,
  isNavigationItemActive,
  isPersonalPath,
  isTeamPath,
  teamNav,
  type NavItem,
} from './_components/console-nav-items';
import { useConsoleShortcuts, type ConsoleJumpTarget } from './_components/console-shortcuts';
import {
  ConsoleNotifications,
  ConsoleSidebar,
  type ConsoleSidebarProps,
} from './_components/console-sidebar';

const ConsoleSearchDialog = lazy(async () => {
  const search = await import('./_components/console-search-dialog');
  return { default: search.ConsoleSearchDialog };
});

const ConsoleMobileNav = lazy(async () => {
  const mobileNav = await import('./_components/console-mobile-nav');
  return { default: mobileNav.ConsoleMobileNav };
});

/** Navigation items plugins add to a team's menu. */
const pluginNavItems: NavItem[] = [
  // fastbuild:slot web.console.nav
];

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg-surface text-text-main md:flex-row">
      {/* Which space is open can come from the query string, so the menu renders in the browser. */}
      <Suspense fallback={<div className="h-14 shrink-0 border-b border-border-main bg-bg-canvas md:h-auto md:w-[232px] md:border-r md:border-b-0" />}>
        <ConsoleNavigation />
      </Suspense>
      <main
        key={pathname}
        className="animate-enter min-h-0 min-w-0 flex-1 overflow-y-auto bg-bg-surface"
      >
        {children}
      </main>
    </div>
  );
}

/** The sidebar, or the header with its menu button below 768px, and the console's keyboard. */
function ConsoleNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const t = useT();
  const user = useAuthStore.use.user();
  const chosen = useSpaces(isWebFeatureEnabled('organization'));
  useEnsurePersonalSpace(chosen);
  // Only the personal space has the accounts page, so its menu shows before the address says so.
  const onAccounts = isNavigationItemActive(pathname, ROUTES.CONSOLE.ACCOUNTS);
  const spaces = onAccounts && chosen.personal ? { ...chosen, active: chosen.personal } : chosen;
  const memberFeatures = useChosenMemberFeatures(
    isWebFeatureEnabled('organization') && isWebFeatureEnabled('mailbox')
  );

  // The sheet is open only for the path it was opened on, so any navigation closes it.
  const [mobileNavPath, setMobileNavPath] = useState<string | null>(null);
  const [mobileNavLoaded, setMobileNavLoaded] = useState(false);
  const mobileNavOpen = mobileNavPath === pathname;
  const mobileNavTriggerRef = useRef<HTMLButtonElement>(null);

  const { active, personal } = spaces;
  const inPersonal = active?.kind === 'personal';
  let mode: ConsoleSidebarProps['mode'] = inPersonal ? 'personal' : 'team';
  if (isAccountPath(pathname)) mode = 'account';

  // A space has only its own pages: a team page in the personal space opens its inbox, and the
  // accounts page, which a team does not have, opens the personal space.
  const personalId = personal?.id;
  const misplaced =
    inPersonal && isTeamPath(pathname)
      ? ROUTES.CONSOLE.MAILBOXES
      : onAccounts && chosen.active && chosen.active.kind !== 'personal'
        ? pathname
        : null;
  useEffect(() => {
    if (misplaced && personalId) router.replace(`${misplaced}?org=${personalId}`);
  }, [misplaced, personalId, router]);

  const team = teamNav(active, memberFeatures, pluginNavItems);
  const account = accountNavItems();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoaded, setSearchLoaded] = useState(false);
  // The inbox owns ⌘K and single-letter keys, so the console keyboard stays off there.
  const onInbox = isNavigationItemActive(pathname, ROUTES.CONSOLE.MAILBOXES);
  const openSearch = () => {
    if (onInbox) {
      openInboxSearch();
      return;
    }
    setSearchLoaded(true);
    setSearchOpen(true);
  };
  const jumpItems = inPersonal
    ? [...team.main.filter(item => isPersonalPath(item.href)), ...account]
    : [...team.main, ...team.outreach, ...team.manage, ...account];
  const jumpTargets: ConsoleJumpTarget[] = jumpItems.map(item => ({
    href: item.href,
    label: t(item.titleKey),
    key: item.goKey,
  }));
  useConsoleShortcuts({
    enabled: !onInbox,
    targets: jumpTargets,
    onOpenSearch: openSearch,
    onGo: href => router.push(href),
  });

  const sidebar: ConsoleSidebarProps = {
    mode,
    spaces,
    team,
    account,
    user,
    onOpenSearch: openSearch,
  };
  let heading = 'Zmail';
  if (mode === 'account') heading = t('nav.accountSettings');
  else if (inPersonal) heading = t('nav.space.personal');
  else if (active) heading = active.name;

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-border-main bg-bg-canvas px-3 md:hidden">
        <Button
          ref={mobileNavTriggerRef}
          variant="ghost"
          isIcon
          className="-ml-1 h-9 w-9 md:hidden"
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
        <p className="min-w-0 flex-1 truncate text-[15px] font-medium tracking-[-0.02em]">
          {heading}
        </p>
        {isWebFeatureEnabled('notification') ? <ConsoleNotifications /> : null}
      </header>

      <aside className="hidden w-[232px] shrink-0 border-r border-border-main bg-bg-canvas md:block">
        <ConsoleSidebar {...sidebar} />
      </aside>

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
            {...sidebar}
            open={mobileNavOpen}
            onOpenChange={open => setMobileNavPath(open ? pathname : null)}
            triggerRef={mobileNavTriggerRef}
          />
        </Suspense>
      ) : null}
    </>
  );
}
