import { fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import UsagePage from '@/app/(protected)/(console)/console/usage/page';
import { TeamOverview } from '@/features/mailbox/components/team-overview';
import { messages } from '@/i18n/modules';

const state = vi.hoisted(() => {
  const query = () => ({
    data: undefined as unknown,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  });
  return {
    scope: {} as unknown,
    mailboxes: query(),
    counts: query(),
    stats: query(),
    base: query(),
    domains: query(),
    invitations: query(),
    connectors: query(),
    connections: query(),
    directory: query(),
  };
});
const redirect = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({ redirect }));
vi.mock('@/features/mailbox/hooks/use-mail-organization', () => ({
  useMailOrganization: () => state.scope,
  mailOrganizationHref: (path: string, id: number) => `${path}?org=${id}`,
}));
vi.mock('@/features/mailbox/hooks/use-mailbox', () => ({
  MAIL_STATS_DAYS: 7,
  useMailboxes: () => state.mailboxes,
  useMailStats: () => state.stats,
  useMailboxDomains: () => state.base,
  useMailDomains: () => state.domains,
}));
vi.mock('@/features/mailbox/hooks/use-inbox', () => ({
  useInboxTimezone: () => ({ zone: 'UTC', ready: true }),
  useInboxCounts: () => state.counts,
}));
vi.mock('@/features/mailbox/hooks/use-external-mail', () => ({
  useExternalMailConnectors: () => state.connectors,
  useExternalMailConnections: () => state.connections,
}));
vi.mock('@/features/mailbox/hooks/use-mailbox-admin', () => ({
  useMailboxDirectory: () => state.directory,
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useOrganizationInvitations: () => state.invitations,
}));
vi.mock('@/features/mailbox/components/onboarding-checklist', () => ({
  OnboardingChecklist: () => <div data-testid="setup-guide" />,
}));
vi.mock('@/features/usage/components/usage-panel', () => ({
  UserUsagePanel: () => <div>Account usage table</div>,
}));

function ready({ canManage = true, personal = false } = {}) {
  return { status: 'ready', organization: { id: 4, name: 'Acme', canManage, personal } };
}

function day(value: string, sent: number, failed: number, received: number) {
  return { day: value, sent, failed, received };
}

function domain(overrides: Record<string, unknown> = {}) {
  return {
    id: 9,
    name: 'acme.com',
    status: 'verified',
    setting_up: false,
    zone: null,
    records: [{ status: 'ok' }],
    ...overrides,
  };
}

function renderOverview(showUsage = true) {
  return render(
    <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
      <TeamOverview showUsage={showUsage} />
    </NextIntlClientProvider>
  );
}

function link(name: string) {
  return screen.getByRole('link', { name });
}

beforeEach(() => {
  redirect.mockReset();
  for (const value of Object.values(state)) {
    if (value && typeof value === 'object' && 'refetch' in value) {
      Object.assign(value, { isPending: false, isError: false });
      (value as { refetch: ReturnType<typeof vi.fn> }).refetch.mockReset();
    }
  }
  state.scope = ready();
  state.mailboxes.data = [{ id: 1, access: { send: true } }];
  state.counts.data = { views: { all_unread: 0 } };
  state.stats.data = [day('2026-11-15', 4, 0, 1), day('2026-11-16', 2, 0, 3)];
  state.base.data = [{ custom_domains_enabled: true }];
  state.domains.data = [domain()];
  state.invitations.data = { items: [] };
  state.connectors.data = [{ id: 'gmail' }];
  state.connections.data = [];
  state.directory.data = {
    meta: { sent_last_24h: 36, daily_send_limit: 200, mailbox_count: 4, max_mailboxes: 50 },
  };
});

describe('team overview', () => {
  it('says when nothing needs attention', () => {
    renderOverview();
    expect(screen.getByRole('heading', { level: 1, name: 'Acme' })).toBeInTheDocument();
    expect(screen.getByText('Nothing needs you right now.')).toBeInTheDocument();
    expect(link('Compose')).toHaveAttribute('href', '/console/mailboxes?org=4&compose=new');
    expect(link('Invite people')).toHaveAttribute('href', '/console/admin/members?org=4');
  });

  it('lists each thing to do with the page that settles it', () => {
    state.counts.data = { views: { all_unread: 3 } };
    state.stats.data = [day('2026-11-16', 2, 1, 3)];
    state.domains.data = [
      domain({ records: [{ status: 'ok' }, { status: 'missing' }] }),
      domain({ id: 10, name: 'busy.example', status: 'pending', setting_up: true }),
    ];
    state.connections.data = [
      { id: 2, status: 'needs_reconnect', account_address: 'ada@gmail.example' },
      { id: 3, status: 'active', account_address: 'fine@gmail.example' },
    ];
    const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    state.invitations.data = {
      items: [
        { status: 'pending', email: 'riley@team.example', expires_at: inHours(24) },
        { status: 'pending', email: 'later@team.example', expires_at: inHours(96) },
        { status: 'accepted', email: 'in@team.example', expires_at: inHours(24) },
      ],
    };
    renderOverview();

    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText('3 unread messages')).toBeInTheDocument();
    expect(screen.getByText('acme.com has 1 DNS record to fix')).toBeInTheDocument();
    expect(link('Fix records')).toHaveAttribute('href', '/console/admin/domains?org=4');
    expect(screen.getByText('1 message failed to send in the last 7 days')).toBeInTheDocument();
    expect(link('View failed')).toHaveAttribute('href', '/console/emails?org=4&status=failed');
    expect(screen.getByText('ada@gmail.example needs you to sign in again')).toBeInTheDocument();
    expect(
      screen.getByText('The invitation to riley@team.example expires soon')
    ).toBeInTheDocument();
  });

  it('never claims all is well when a check failed, and retries that check', () => {
    state.counts.isError = true;
    state.counts.data = undefined;
    renderOverview();
    expect(screen.queryByText('Nothing needs you right now.')).not.toBeInTheDocument();
    expect(screen.getByText('Some checks could not be loaded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(state.counts.refetch).toHaveBeenCalled();
    expect(state.stats.refetch).not.toHaveBeenCalled();
  });

  it('draws the week and labels every bar', () => {
    renderOverview();
    const chart = screen.getByRole('group', { name: 'Emails per day over the last 7 days' });
    expect(
      within(chart)
        .getAllByRole('img')
        .map(bar => bar.getAttribute('aria-label'))
    ).toEqual(['Nov 15: 4 sent, 0 failed, 1 received', 'Nov 16: 2 sent, 0 failed, 3 received']);
    expect(screen.getByText('6 sent, 0 failed, 4 received')).toBeInTheDocument();
  });

  it('shows managers the limits, and members neither limits nor management', () => {
    const view = renderOverview();
    expect(screen.getByRole('progressbar', { name: 'Sends, last 24 hours' })).toHaveAttribute(
      'aria-valuetext',
      '36 of 200'
    );
    expect(screen.getByRole('progressbar', { name: 'Domains' })).toHaveAttribute(
      'aria-valuetext',
      '1 of 10'
    );
    view.unmount();

    state.scope = ready({ canManage: false });
    renderOverview();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Invite people' })).not.toBeInTheDocument();
  });

  it('puts setting up first until the team has a mailbox', () => {
    const attention = () => screen.getByRole('heading', { name: 'Needs attention' });
    const guideFollows = () =>
      Boolean(
        attention().compareDocumentPosition(screen.getByTestId('setup-guide')) &
        Node.DOCUMENT_POSITION_FOLLOWING
      );
    const view = renderOverview();
    expect(guideFollows()).toBe(true);
    view.unmount();

    state.mailboxes.data = [];
    renderOverview();
    expect(guideFollows()).toBe(false);
    expect(screen.queryByRole('link', { name: 'Compose' })).not.toBeInTheDocument();
  });

  it('keeps the account usage behind a disclosure, where the feature is on', async () => {
    const view = renderOverview();
    const toggle = screen.getByRole('button', { name: /API and AI usage/u });
    expect(screen.queryByText('Account usage table')).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(await screen.findByText('Account usage table')).toBeInTheDocument();
    view.unmount();

    renderOverview(false);
    expect(screen.queryByRole('button', { name: /API and AI usage/u })).not.toBeInTheDocument();
  });

  it('shows nothing of the personal space while it moves to its inbox', () => {
    state.scope = ready({ personal: true });
    renderOverview();
    expect(screen.queryByText('Acme')).not.toBeInTheDocument();
    expect(screen.queryByText('Needs attention')).not.toBeInTheDocument();
  });

  it('sends the old usage page to the overview', () => {
    UsagePage();
    expect(redirect).toHaveBeenCalledWith('/console');
  });
});
