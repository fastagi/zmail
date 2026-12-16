'use client';

import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Building2, Check, ChevronsUpDown, Settings2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ROUTES, getOrganizationRoute } from '@/constants/routes';
import { useOrganizations } from '@/features/organization/hooks/use-organizations';
import { ACTIVE_ORGANIZATION_STORAGE_KEY } from '@/features/organization/utils/active-organization';
import { useT } from '@/i18n';

const organizationPath = /^\/console\/organizations\/([1-9]\d*)(?:\/|$)/;
const organizationIdPattern = /^[1-9]\d{0,15}$/u;

const queryScopedConsolePaths = new Set<string>([
  ROUTES.CONSOLE.EMAILS,
  ROUTES.CONSOLE.MAILBOXES,
  ROUTES.CONSOLE.MAIL_BROADCASTS,
  ROUTES.CONSOLE.MAIL_CONTACTS,
  ROUTES.CONSOLE.MAIL_TEMPLATES,
  ROUTES.CONSOLE.MAIL_DOMAIN,
  ROUTES.CONSOLE.ADMIN_MAILBOXES,
  ROUTES.CONSOLE.ADMIN_PLATFORM_ACCOUNTS,
  ROUTES.CONSOLE.ADMIN_AI_TRIAGE,
  ROUTES.CONSOLE.ADMIN_EXTERNAL_CONNECTIONS,
  ROUTES.CONSOLE.DEVELOPERS,
]);

// The trigger's label depends on cached organizations and session storage, neither of which the
// server render has; it shows the server's label until hydration so a lazily hydrated boundary that
// finds the list already cached does not mismatch the server HTML.
const subscribeToHydration = () => () => undefined;
const getClientHydrationSnapshot = () => true;
const getServerHydrationSnapshot = () => false;

function rememberOrganization(organizationId: number): void {
  try {
    window.sessionStorage.setItem(ACTIVE_ORGANIZATION_STORAGE_KEY, String(organizationId));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function readRememberedOrganization(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_ORGANIZATION_STORAGE_KEY) ?? '';
    return organizationIdPattern.test(raw) ? Number(raw) : null;
  } catch {
    return null;
  }
}

export function OrganizationSwitcher() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const t = useT();
  const organizations = useOrganizations();
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    getClientHydrationSnapshot,
    getServerHydrationSnapshot
  );
  const items = hydrated ? (organizations.data?.items ?? []) : [];

  const pathMatch = organizationPath.exec(pathname);
  const queryOrg = searchParams.get('org') ?? '';
  const queryId = organizationIdPattern.test(queryOrg) ? Number(queryOrg) : null;
  const candidateId = pathMatch ? Number(pathMatch[1]) : (queryId ?? readRememberedOrganization());
  const selected = items.find(({ id }) => id === candidateId) ?? items[0];
  const staysOnCurrentPage = queryScopedConsolePaths.has(pathname);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          noScale
          className="max-w-[11rem] justify-between gap-[7px] rounded-[9px] pr-2 pl-1 text-text-main md:max-w-[15rem]"
          aria-label={t('nav.organizations')}
        >
          <span
            aria-hidden="true"
            className="flex size-[22px] shrink-0 items-center justify-center rounded-md bg-[#EEF0F3] text-[10.5px] font-semibold text-text-subtle dark:bg-white/[0.08]"
          >
            {selected?.name ? initialsOf(selected.name) : <Building2 className="size-3.5" />}
          </span>
          <span className="hidden min-w-0 flex-1 truncate text-left sm:block">
            {selected?.name ?? t('nav.organizations')}
          </span>
          <ChevronsUpDown
            className="hidden size-3.5 text-muted-foreground sm:block"
            aria-hidden="true"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>{t('nav.organizations')}</DropdownMenuLabel>
        {items.map(organization => {
          const href = staysOnCurrentPage
            ? `${pathname}?org=${organization.id}`
            : getOrganizationRoute(organization.id);
          return (
            <DropdownMenuItem
              key={organization.id}
              asChild
              onSelect={() => rememberOrganization(organization.id)}
            >
              <Link href={href}>
                <span className="min-w-0 flex-1 truncate">{organization.name}</span>
                {organization.id === selected?.id ? (
                  <Check className="ml-auto size-4" aria-hidden="true" />
                ) : null}
              </Link>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`${ROUTES.CONSOLE.SETTINGS}?tab=organizations`}>
            <Settings2 className="size-4" aria-hidden="true" />
            {t('nav.manageOrganizations')}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Up to two initials of the organization's name, for its tile in the header. */
function initialsOf(name: string): string {
  return name
    .split(/\s+/u)
    .filter(Boolean)
    .map(part => Array.from(part)[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}
