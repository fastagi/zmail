import { ROUTES } from '@/constants/routes';
import type { Organization } from '@/features/organization/types';

/** Session key of the organization this tab last acted in. */
export const ACTIVE_ORGANIZATION_STORAGE_KEY = 'zmail.activeOrganizationId';
/** The organization any tab last acted in; a new tab or a later sign-in starts there. */
export const LAST_ORGANIZATION_STORAGE_KEY = 'zmail.lastOrganizationId';
/** The space chosen under Account, Spaces to start in; absent means the last one used. */
export const START_ORGANIZATION_STORAGE_KEY = 'zmail.startOrganizationId';

export const organizationIdPattern = /^[1-9]\d{0,15}$/u;

function readId(storage: () => Storage, key: string): number | null {
  try {
    const raw = storage().getItem(key) ?? '';
    return organizationIdPattern.test(raw) ? Number(raw) : null;
  } catch {
    // Storage may be unavailable in restricted contexts; the organization list stays authoritative.
    return null;
  }
}

/** The organization to act in without one in the address: this tab's, the chosen start, or the last. */
export function readActiveOrganization(): number | null {
  if (typeof window === 'undefined') return null;
  return (
    readId(() => window.sessionStorage, ACTIVE_ORGANIZATION_STORAGE_KEY) ??
    readStartOrganization() ??
    readId(() => window.localStorage, LAST_ORGANIZATION_STORAGE_KEY)
  );
}

export function rememberActiveOrganization(organizationId: number): void {
  try {
    window.sessionStorage.setItem(ACTIVE_ORGANIZATION_STORAGE_KEY, String(organizationId));
    window.localStorage.setItem(LAST_ORGANIZATION_STORAGE_KEY, String(organizationId));
  } catch {
    // The address still names the organization.
  }
}

export function readStartOrganization(): number | null {
  if (typeof window === 'undefined') return null;
  return readId(() => window.localStorage, START_ORGANIZATION_STORAGE_KEY);
}

/** Null starts in the last space used. */
export function writeStartOrganization(organizationId: number | null): void {
  try {
    if (organizationId === null) window.localStorage.removeItem(START_ORGANIZATION_STORAGE_KEY);
    else window.localStorage.setItem(START_ORGANIZATION_STORAGE_KEY, String(organizationId));
  } catch {
    // Without storage the console keeps starting in the first team.
  }
}

/** Forgets the remembered active organization when it is the given one. */
export function forgetActiveOrganization(organizationId: number): void {
  try {
    const id = String(organizationId);
    if (window.sessionStorage.getItem(ACTIVE_ORGANIZATION_STORAGE_KEY) === id) {
      window.sessionStorage.removeItem(ACTIVE_ORGANIZATION_STORAGE_KEY);
    }
    for (const key of [LAST_ORGANIZATION_STORAGE_KEY, START_ORGANIZATION_STORAGE_KEY]) {
      if (window.localStorage.getItem(key) === id) window.localStorage.removeItem(key);
    }
  } catch {
    // Nothing was remembered.
  }
}

/**
 * Whether a page without an organization in its address must open in a team: a link to the template
 * library from the public site cannot name one, and the personal space has no templates.
 */
export function opensInTeam(pathname: string | null): boolean {
  return pathname === ROUTES.CONSOLE.MAIL_TEMPLATES;
}

/**
 * The named organization, else the first team, else whatever there is (the personal space). With
 * `teamFirst` a named personal space gives way to a team.
 */
export function pickOrganization(
  items: readonly Organization[] | undefined,
  organizationId: number | null,
  teamFirst = false
): Organization | undefined {
  return (
    items?.find(
      item => item.id === organizationId && !(teamFirst && item.kind === 'personal')
    ) ??
    items?.find(item => item.kind !== 'personal') ??
    items?.[0]
  );
}
