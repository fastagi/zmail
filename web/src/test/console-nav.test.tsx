import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ConsoleLayout from '@/app/(protected)/(console)/console/layout';
import type { Organization } from '@/features/organization/types';
import { messages } from '@/i18n/modules';

const state = vi.hoisted(() => ({
  pathname: '/console/emails',
  search: '',
  organizations: [] as unknown[] | undefined,
  failed: false,
  replace: vi.fn(),
  push: vi.fn(),
  ensure: vi.fn(),
}));

vi.mock('next/navigation', () => {
  const router = { replace: state.replace, push: state.push };
  return {
    useRouter: () => router,
    usePathname: () => state.pathname,
    useSearchParams: () => new URLSearchParams(state.search),
  };
});
vi.mock('@/features/auth/hooks/use-auth', () => ({
  useLogout: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/features/auth/store/auth-store', () => ({
  useAuthStore: { use: { user: () => ({ name: 'Ada', email: 'ada@example.com' }) } },
}));
vi.mock('@/config/features', () => ({
  isWebFeatureEnabled: (feature: string) => feature === 'mailbox' || feature === 'organization',
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useOrganizations: () => ({
    data: state.organizations ? { items: state.organizations } : undefined,
    isPending: !state.organizations && !state.failed,
  }),
  useEnsurePersonalOrganization: () => ({ mutate: state.ensure, isIdle: true }),
}));
vi.mock('@/features/mailbox/components/personal-nav', () => ({
  default: () => <a href="/console/mailboxes">Personal inbox</a>,
}));

function space(id: number, name: string, extra: Partial<Organization> = {}) {
  return { id, name, slug: name.toLowerCase(), role: 'owner', kind: 'team', ...extra };
}

const personal = space(1, 'Personal', { kind: 'personal' });
const everyFeature = {
  broadcasts: true,
  contacts: true,
  templates: true,
  api_keys: true,
  mail_clients: true,
  developer: true,
};

function layoutTree() {
  return (
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      <ConsoleLayout>
        <p>page</p>
      </ConsoleLayout>
    </NextIntlClientProvider>
  );
}

const sidebar = () => within(screen.getByRole('complementary'));
const linkNames = () =>
  within(sidebar().getByRole('navigation'))
    .getAllByRole('link')
    .map(link => link.textContent);

describe('console navigation', () => {
  beforeEach(() => {
    state.pathname = '/console/emails';
    state.search = '';
    state.organizations = [personal, space(2, 'Atlas'), space(3, 'Borealis')];
    state.replace.mockReset();
    state.push.mockReset();
    state.ensure.mockReset();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('lists a team menu in three groups for an owner, every link in that team', () => {
    render(layoutTree());

    expect(linkNames()).toEqual([
      'Overview',
      'Inbox',
      'Delivery log',
      'Broadcasts',
      'Contacts',
      'Templates',
      'Developers',
      'Members',
      'Mailboxes',
      'Domains and sending',
      'AI triage',
      'Platform accounts',
      'Team settings',
    ]);
    const log = sidebar().getByRole('link', { name: 'Delivery log' });
    expect(log).toHaveAttribute('href', '/console/emails?org=2');
    expect(log).toHaveAttribute('aria-current', 'page');
  });

  it('hides managing and what a member was not granted', () => {
    state.organizations = [
      personal,
      space(2, 'Atlas', {
        role: 'member',
        features: { ...everyFeature, broadcasts: false, templates: false, developer: false },
      }),
    ];
    render(layoutTree());

    // Developers stays for a member who may only hold API keys.
    expect(linkNames()).toEqual(['Overview', 'Inbox', 'Delivery log', 'Contacts', 'Developers']);
    expect(sidebar().queryByRole('group', { name: 'Manage team' })).toBeNull();
  });

  it('shows the personal menu alone in the personal space and leaves team pages', async () => {
    state.search = 'org=1';
    render(layoutTree());

    expect(await sidebar().findByRole('link', { name: 'Personal inbox' })).toBeInTheDocument();
    expect(sidebar().queryByRole('link', { name: 'Broadcasts' })).toBeNull();
    expect(state.replace).toHaveBeenCalledWith('/console/mailboxes?org=1');
  });

  it('keeps API keys reachable in the personal space for someone without a team', () => {
    state.organizations = [personal];
    state.pathname = '/console/developers';
    render(layoutTree());
    expect(state.replace).not.toHaveBeenCalled();
  });

  it('guesses no menu while the spaces load, and keeps the team pages when they cannot', () => {
    state.organizations = undefined;
    const view = render(layoutTree());
    expect(sidebar().queryByRole('link', { name: 'Delivery log' })).not.toBeInTheDocument();

    state.failed = true;
    view.rerender(layoutTree());
    expect(sidebar().getByRole('link', { name: 'Delivery log' })).toBeInTheDocument();
    state.failed = false;
  });

  it('opens the accounts page in the personal space even when a team was active', () => {
    state.pathname = '/console/accounts';
    render(layoutTree());
    expect(state.replace).toHaveBeenCalledWith('/console/accounts?org=1');
    // The personal menu is there at once, without waiting for the new address.
    expect(screen.queryByRole('link', { name: 'Delivery log' })).not.toBeInTheDocument();
  });

  it('switches between the personal space and the teams from one menu', () => {
    render(layoutTree());

    fireEvent.keyDown(sidebar().getByRole('button', { name: 'Switch space, now Atlas' }), {
      key: 'Enter',
    });
    const menu = screen.getByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map(item => item.textContent)
    ).toEqual([
      'APersonalOnly you',
      'AAtlasOwner',
      'BBorealisOwner',
      'Create a team',
      'Manage spaces',
    ]);
    expect(within(menu).getByRole('menuitem', { name: /Personal/u })).toHaveAttribute(
      'href',
      '/console/mailboxes?org=1'
    );
    const other = within(menu).getByRole('menuitem', { name: /Borealis/u });
    expect(other).toHaveAttribute('href', '/console?org=3');
    fireEvent.click(other);
    expect(window.sessionStorage.getItem('zmail.activeOrganizationId')).toBe('3');
  });

  it('starts in the space last used, and in a team before the personal space', () => {
    const { unmount } = render(layoutTree());
    expect(sidebar().getByRole('button', { name: 'Switch space, now Atlas' })).toBeInTheDocument();
    unmount();

    window.localStorage.setItem('zmail.lastOrganizationId', '3');
    render(layoutTree());
    expect(
      sidebar().getByRole('button', { name: 'Switch space, now Borealis' })
    ).toBeInTheDocument();
  });

  it('gives account settings their own menu with the way back', () => {
    state.pathname = '/console/account/security';
    render(layoutTree());

    expect(linkNames()).toEqual(['Profile', 'Spaces', 'Preferences', 'Security', 'Mail apps']);
    expect(sidebar().getByRole('link', { name: 'Security' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(sidebar().getByRole('link', { name: 'Back to Atlas' })).toHaveAttribute(
      'href',
      '/console?org=2'
    );
  });

  it('opens a personal space once for an account without one', () => {
    state.organizations = undefined;
    const view = render(layoutTree());
    expect(state.ensure).not.toHaveBeenCalled();

    state.organizations = [space(2, 'Atlas')];
    view.rerender(layoutTree());
    expect(state.ensure).toHaveBeenCalledTimes(1);
  });

  // #79: below the sidebar breakpoint a header menu offers the same destinations.
  it('offers the same menu on narrow screens, closing on navigation', async () => {
    const view = render(layoutTree());

    const menuButton = screen.getByRole('button', { name: 'Open navigation menu' });
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    menuButton.focus();
    fireEvent.click(menuButton);
    const sheet = await screen.findByRole('dialog', { name: 'Console navigation' });
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    for (const name of ['Overview', 'Inbox', 'Contacts', 'Members', 'Account settings']) {
      expect(within(sheet).getByRole('link', { name })).toBeInTheDocument();
    }

    fireEvent.keyDown(sheet, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(menuButton).toHaveFocus();

    fireEvent.click(menuButton);
    await screen.findByRole('dialog', { name: 'Console navigation' });
    state.pathname = '/console/mail-contacts';
    view.rerender(layoutTree());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
