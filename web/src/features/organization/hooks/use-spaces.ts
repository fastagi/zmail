'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

import {
  useEnsurePersonalOrganization,
  useOrganizations,
} from '@/features/organization/hooks/use-organizations';
import type { Organization } from '@/features/organization/types';
import {
  opensInTeam,
  organizationIdPattern,
  pickOrganization,
  readActiveOrganization,
} from '@/features/organization/utils/active-organization';

const organizationPath = /^\/console\/organizations\/([1-9]\d*)(?:\/|$)/u;
const subscribeToNothing = () => () => undefined;

/**
 * False on the server and while hydrating, true afterwards. The organization list can already be
 * cached by the time a boundary hydrates; rendering it then would not match the server's markup.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false
  );
}

export interface Spaces {
  /** False until the list is known. */
  ready: boolean;
  /** True while the list is on its way; false once it is here, failed, or is not wanted. */
  loading: boolean;
  personal: Organization | undefined;
  teams: readonly Organization[];
  /** The space the console acts in. */
  active: Organization | undefined;
}

/**
 * The caller's spaces: their personal one and their teams, with the one the console acts in. The
 * address decides first (an organization page, then `?org=`), then this tab's last choice.
 */
export function useSpaces(enabled = true): Spaces {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const organizations = useOrganizations(enabled);
  const hydrated = useHydrated();
  const items = hydrated && enabled ? organizations.data?.items : undefined;

  const named = organizationPath.exec(pathname)?.[1] ?? searchParams.get('org') ?? '';
  const namedId = organizationIdPattern.test(named) ? Number(named) : null;
  return {
    ready: items !== undefined,
    loading: enabled && (!hydrated || organizations.isPending),
    personal: items?.find(item => item.kind === 'personal'),
    teams: items?.filter(item => item.kind !== 'personal') ?? [],
    active: pickOrganization(
      items,
      namedId ?? (hydrated ? readActiveOrganization() : null),
      namedId === null && opensInTeam(pathname)
    ),
  };
}

/**
 * Opens the caller's personal space once when their list has none, so every account has one
 * without a step of its own. An API from before personal spaces refuses it; the teams still work.
 */
export function useEnsurePersonalSpace({ ready, personal }: Pick<Spaces, 'ready' | 'personal'>) {
  const { mutate, isIdle } = useEnsurePersonalOrganization();
  const missing = ready && !personal;
  useEffect(() => {
    if (missing && isIdle) mutate();
  }, [missing, isIdle, mutate]);
}
