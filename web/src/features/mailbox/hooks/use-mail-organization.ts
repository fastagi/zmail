'use client';

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';

import { useOrganizations } from '@/features/organization/hooks/use-organizations';
import { useHydrated } from '@/features/organization/hooks/use-spaces';
import type {
  DeveloperScope,
  MemberFeatures,
  Organization,
} from '@/features/organization/types';
import {
  opensInTeam,
  organizationIdPattern,
  pickOrganization,
  readActiveOrganization,
  rememberActiveOrganization,
} from '@/features/organization/utils/active-organization';
import { effectiveMemberFeatures } from '@/features/organization/utils/member-features';
import { useT } from '@/i18n';

import {
  MAIL_ORGANIZATION_PARAM,
  ORGANIZATION_SCOPED_PARAMS,
} from '@/features/mailbox/components/mailbox-params';

export { MAIL_ORGANIZATION_PARAM };

/** The organization the mail pages act in, with what the member may do there. */
export interface MailOrganization {
  id: number;
  name: string;
  /** Whether it is the caller's own personal space, which nobody else can join. */
  personal: boolean;
  /** Owners and admins create and delete mailboxes; the API remains the authority. */
  canManage: boolean;
  /** The features this member may use here; owners and admins have every one. */
  features: MemberFeatures;
  /**
   * The sending domains this member's developer access covers; null for owners and admins, who
   * are unrestricted, and for members without developer access.
   */
  developerScope?: DeveloperScope | null;
}

export type MailOrganizationScope =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  /** The user belongs to no organization, so there is no mail to show. */
  | { status: 'empty' }
  | {
      status: 'ready';
      organization: MailOrganization;
      organizations: readonly Organization[];
      select: (organizationId: number) => void;
    };

/** A mail page path that keeps the organization, for links between the mail pages. */
export function mailOrganizationHref(path: string, organizationId: number): string {
  return `${path}?${MAIL_ORGANIZATION_PARAM}=${organizationId}`;
}

/** Which organization the `org` parameter, or else the session's last choice, names. */
function useOrganizationChoice(enabled = true) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const organizations = useOrganizations(enabled);
  const hydrated = useHydrated();

  const items = organizations.data?.items;
  const hasExplicitOrg = searchParams.has(MAIL_ORGANIZATION_PARAM);
  const raw = searchParams.get(MAIL_ORGANIZATION_PARAM) ?? '';
  const requestedId = organizationIdPattern.test(raw) ? Number(raw) : null;
  const storedId = !hasExplicitOrg && hydrated ? readActiveOrganization() : null;
  const candidateId = hasExplicitOrg ? requestedId : storedId;
  const selected = pickOrganization(
    items,
    candidateId,
    !hasExplicitOrg && opensInTeam(pathname)
  );
  return { organizations, hydrated, items, requestedId, selected };
}

/**
 * The organization a mail page would show, chosen like `useMailOrganization` but read only: it
 * never changes the URL or the stored choice, so pages outside the mail area can use it. Undefined
 * while loading or when the user belongs to no organization.
 */
export function useChosenMailOrganization(enabled = true): Organization | undefined {
  const { hydrated, selected } = useOrganizationChoice(enabled);
  return hydrated && enabled ? selected : undefined;
}

/** Whether the console acts in the caller's personal space rather than in a team. */
export function useIsPersonalSpace(): boolean {
  return useChosenMailOrganization()?.kind === 'personal';
}

/**
 * The features the member may use in the organization the console acts in, or undefined while
 * that is not known yet (loading, or no organization). Used to hide navigation entries.
 */
export function useChosenMemberFeatures(enabled = true): MemberFeatures | undefined {
  const organization = useChosenMailOrganization(enabled);
  return organization ? effectiveMemberFeatures(organization.role, organization.features) : undefined;
}

/**
 * The organization of a mail page. The choice lives in the `org` query parameter, so a link or a
 * reload keeps it. Navigating via the sidebar (no `org` parameter) restores the last chosen
 * organization of the session; an unknown explicit `org` parameter falls back to the first one.
 * When that unknown organization is a real id (one the user left or was removed from), the
 * switch is said aloud and the ids of the old organization's mail (`open`, `box`, ...) are
 * dropped, so a stale link never opens anything in the new one.
 */
export function useMailOrganization(): MailOrganizationScope {
  const t = useT('mailbox');
  const router = useRouter();
  const pathname = usePathname();
  const { organizations, hydrated, items, requestedId, selected } = useOrganizationChoice();
  const selectedId = selected?.id;
  const selectedName = selected?.name ?? '';
  const lost =
    requestedId !== null && items !== undefined && !items.some(item => item.id === requestedId);

  useEffect(() => {
    if (selectedId === undefined) return;
    rememberActiveOrganization(selectedId);
    if (selectedId === requestedId) return;
    const next = new URLSearchParams(window.location.search);
    if (next.get(MAIL_ORGANIZATION_PARAM) === String(selectedId)) return;
    next.set(MAIL_ORGANIZATION_PARAM, String(selectedId));
    if (lost) {
      for (const param of ORGANIZATION_SCOPED_PARAMS) next.delete(param);
      toast.error(t('organization.unavailable', { name: selectedName }), {
        id: 'mail-organization-unavailable',
      });
    }
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }, [lost, pathname, requestedId, router, selectedId, selectedName, t]);

  if (!hydrated || organizations.isPending) return { status: 'loading' };
  if (organizations.error || !items) {
    return { status: 'error', retry: () => void organizations.refetch() };
  }
  if (!selected) return { status: 'empty' };
  return {
    status: 'ready',
    organization: {
      id: selected.id,
      name: selected.name,
      personal: selected.kind === 'personal',
      canManage: selected.role === 'owner' || selected.role === 'admin',
      features: effectiveMemberFeatures(selected.role, selected.features),
      developerScope: selected.developer_scope ?? null,
    },
    organizations: items,
    select: organizationId => {
      rememberActiveOrganization(organizationId);
      router.replace(mailOrganizationHref(pathname, organizationId), { scroll: false });
    },
  };
}
