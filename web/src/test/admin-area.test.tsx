import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import AdminPage from '@/app/(protected)/(console)/console/admin/page';
import AdminExternalConnectionsPage from '@/app/(protected)/(console)/console/admin/external-connections/page';
import OrganizationsPage from '@/app/(protected)/(console)/console/organizations/page';
import { AdminShell } from '@/features/mailbox/components/admin/admin-shell';
import { OrganizationRedirect } from '@/features/organization/components/organization-redirect';
import { messages } from '@/i18n/modules';
import nextConfig from '../../next.config';

const state = vi.hoisted(() => ({
  role: 'owner',
  pathname: '/console/admin/mailboxes',
  notFound: vi.fn(),
  replace: vi.fn(),
  redirect: vi.fn(),
  context: {} as { data?: { role: string }; error?: unknown },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: state.replace }),
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams('org=1'),
  notFound: () => state.notFound(),
  redirect: (href: string) => state.redirect(href),
}));
vi.mock('@/features/organization/hooks/use-organizations', () => {
  const now = '2026-11-16T10:00:00Z';
  return {
    useOrganizationContext: () => state.context,
    useOrganizations: () => ({
      data: {
        items: [
          { id: 1, name: 'Acme', slug: 'acme', role: state.role, created_at: now, updated_at: now },
        ],
        meta: { current_page: 1, per_page: 25, total: 1, last_page: 1, from: 1, to: 1 },
        links: { first: '', last: '', prev: null, next: null },
      },
      isPending: false,
      error: null,
      refetch: vi.fn(),
    }),
  };
});

function renderWithMessages(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      {node}
    </NextIntlClientProvider>
  );
}

describe('organization admin area', () => {
  beforeEach(() => {
    state.role = 'owner';
    state.pathname = '/console/admin/mailboxes';
    state.notFound.mockReset();
    state.replace.mockReset();
    state.redirect.mockReset();
    state.context = {};
  });

  it('a member gets the console 404', () => {
    state.role = 'member';
    renderWithMessages(
      <AdminShell>
        <p>admin content</p>
      </AdminShell>
    );
    expect(state.notFound).toHaveBeenCalled();
  });

  it('a member reaches the mail setup, which says whom to ask', () => {
    state.role = 'member';
    state.pathname = '/console/admin/setup';
    renderWithMessages(
      <AdminShell>
        <p>ask an admin</p>
      </AdminShell>
    );
    expect(screen.getByText('ask an admin')).toBeInTheDocument();
    expect(state.notFound).not.toHaveBeenCalled();
  });

  it('owners and admins see the page', () => {
    for (const role of ['owner', 'admin']) {
      state.role = role;
      const { unmount } = renderWithMessages(
        <AdminShell>
          <p>admin content</p>
        </AdminShell>
      );
      expect(screen.getByText('admin content')).toBeInTheDocument();
      unmount();
    }
    expect(state.notFound).not.toHaveBeenCalled();
  });

  it('opens on members and lists outside accounts under mailboxes, keeping the team', async () => {
    await AdminPage({ searchParams: Promise.resolve({ org: '7' }) });
    expect(state.redirect).toHaveBeenLastCalledWith('/console/admin/members?org=7');
    await AdminExternalConnectionsPage({ searchParams: Promise.resolve({}) });
    expect(state.redirect).toHaveBeenLastCalledWith('/console/admin/mailboxes');
  });

  it('sends the former organization list to Spaces with a waiting invitation', async () => {
    await OrganizationsPage({ searchParams: Promise.resolve({ accept: '1' }) });
    expect(state.redirect).toHaveBeenLastCalledWith('/console/account/spaces?accept=1');
    await OrganizationsPage({ searchParams: Promise.resolve({}) });
    expect(state.redirect).toHaveBeenLastCalledWith('/console/account/spaces');
  });

  it.each([
    ['owner', 'invitations', '/console/admin/members?org=7&tab=invitations'],
    ['admin', 'members', '/console/admin/members?org=7'],
    ['admin', 'usage', '/console/admin/settings?org=7'],
    ['owner', undefined, '/console/admin/settings?org=7'],
    ['member', 'invitations', '/console/account/spaces'],
  ])('moves an old organization link of a %s (%s) to %s', (role, tab, target) => {
    state.context = { data: { role } };
    renderWithMessages(<OrganizationRedirect organizationId={7} tab={tab} />);
    expect(state.replace).toHaveBeenCalledWith(target);
  });

  it('sends someone no longer in the organization to Spaces, once that is known', () => {
    const { unmount } = renderWithMessages(<OrganizationRedirect organizationId={7} />);
    expect(state.replace).not.toHaveBeenCalled();
    unmount();
    state.context = { error: new Error('gone') };
    renderWithMessages(<OrganizationRedirect organizationId={7} />);
    expect(state.replace).toHaveBeenCalledWith('/console/account/spaces');
  });

  it('old domain paths redirect', async () => {
    const redirects = await nextConfig.redirects?.();
    expect(redirects).toEqual(
      expect.arrayContaining([
        {
          source: '/console/mail-domain',
          destination: '/console/admin/domains',
          permanent: false,
        },
        {
          source: '/console/mail-domain/:zoneId/dns',
          destination: '/console/admin/domains/:zoneId/dns',
          permanent: false,
        },
      ])
    );
  });
});
