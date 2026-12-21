import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountsPage } from '@/features/mailbox/components/accounts/accounts-page';
import { ConnectAccountPage } from '@/features/mailbox/components/accounts/connect-account-page';
import type {
  ExternalMailConnection,
  ExternalMailConnector,
} from '@/features/mailbox/external-mail-schemas';
import { externalMailService } from '@/features/mailbox/services/external-mail-service';
import type { PublicMailboxOptions } from '@/features/mailbox/services/public-mailbox-service';
import type { Mailbox } from '@/features/mailbox/types';
import { useEnsurePersonalSpace, useSpaces } from '@/features/organization/hooks/use-spaces';
import { messages } from '@/i18n/modules';
import enMailbox from '@/i18n/modules/mailbox/en-US';
import zhMailbox from '@/i18n/modules/mailbox/zh-Hans';

const external = vi.hoisted(() => ({
  connectors: vi.fn(),
  connections: vi.fn(),
  syncRuns: vi.fn(),
  start: vi.fn(),
  bindCredentials: vi.fn(),
  disconnect: vi.fn(),
}));
const organizations = vi.hoisted(() => ({ list: vi.fn(), ensurePersonal: vi.fn() }));
const mailboxes = vi.hoisted(() => ({ list: vi.fn() }));
const free = vi.hoisted(() => ({ options: vi.fn(), availability: vi.fn(), claim: vi.fn() }));
const navigate = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/features/mailbox/utils/external-mail', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/mailbox/utils/external-mail')>()),
  navigateToProvider: navigate,
}));
vi.mock('@/features/organization/services/organization-service', () => ({
  organizationService: organizations,
}));
vi.mock('@/features/mailbox/services/mailbox-service', () => ({ mailboxService: mailboxes }));
vi.mock('@/features/mailbox/services/public-mailbox-service', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/mailbox/services/public-mailbox-service')>()),
  publicMailboxService: free,
}));

const PERSONAL = 7;
const TEAM = 3;
const gmail: ExternalMailConnector = {
  id: 'gmail',
  auth_kind: 'oauth2',
  capabilities: { read: true },
};
const imap: ExternalMailConnector = {
  id: 'imap',
  auth_kind: 'password',
  capabilities: { read: true, send: true },
};

/** What the console's sidebar does on every page. */
function ConsoleSpaces() {
  useEnsurePersonalSpace(useSpaces());
  return null;
}

beforeEach(() => {
  for (const group of [external, organizations, mailboxes, free]) {
    for (const fn of Object.values(group)) fn.mockReset();
  }
  // Spied on rather than module-mocked: the hooks import the service on demand, and two imports at
  // once can leave one of them with the unmocked module.
  for (const name of Object.keys(external) as (keyof typeof external)[]) {
    vi.spyOn(externalMailService, name).mockImplementation(external[name]);
  }
  navigate.mockReset();
  router.push.mockReset();
  toast.success.mockReset();
  window.sessionStorage.clear();
  // The address still names the team the caller came from.
  window.history.replaceState(null, '', `/console/accounts?org=${TEAM}`);
  organizations.list.mockResolvedValue({
    items: [organization(TEAM, 'team'), organization(PERSONAL, 'personal')],
  });
  external.connectors.mockResolvedValue([gmail, imap]);
  external.connections.mockResolvedValue([]);
  external.syncRuns.mockResolvedValue([]);
  mailboxes.list.mockResolvedValue([]);
  free.options.mockResolvedValue(options());
});

describe('accounts page', () => {
  it('lists connected accounts and Zmail addresses of the personal space', async () => {
    external.connections.mockResolvedValue([
      connection({ id: 1, mailbox_id: 41, account_address: 'me@gmail.com' }),
      connection({
        id: 2,
        provider: 'imap',
        mailbox_id: 42,
        account_address: 'me@icloud.com',
        status: 'needs_reconnect',
        last_synced_at: null,
      }),
    ]);
    mailboxes.list.mockResolvedValue([
      mailbox(41, 'me@gmail.com', { origin: 'connected', send: false }),
      mailbox(42, 'me@icloud.com', { origin: 'connected' }),
      mailbox(43, 'ada@zmail.im'),
    ]);
    free.options.mockResolvedValue(
      options({
        claimed_count: 1,
        claimed_address: 'ada@zmail.im',
        claimed_organization_id: PERSONAL,
        claimed_mailbox_id: 43,
      })
    );
    renderWith(<AccountsPage />);

    const first = await rowOf('me@gmail.com');
    expect(within(first).getByText('Read')).toBeInTheDocument();
    expect(first).toHaveTextContent('Connected');
    expect(within(first).queryByRole('link', { name: /Reconnect/u })).toBeNull();

    const second = await rowOf('me@icloud.com');
    expect(second).toHaveTextContent('iCloud · app password');
    expect(second).toHaveTextContent('Read and send');
    expect(second).toHaveTextContent('Not yet');
    expect(second).toHaveTextContent('Sign in again');
    expect(within(second).getByRole('link', { name: 'Reconnect me@icloud.com' })).toHaveAttribute(
      'href',
      `/console/accounts/connect?org=${PERSONAL}&connection=2`
    );

    const third = await rowOf('ada@zmail.im');
    await waitFor(() => expect(third).toHaveTextContent('Your free Zmail address'));
    expect(third).toHaveTextContent('Live');

    expect(screen.getByRole('link', { name: 'Connect account' })).toHaveAttribute(
      'href',
      `/console/accounts/connect?org=${PERSONAL}`
    );
    expect(screen.queryByLabelText('Choose your address')).toBeNull();
    // Never the team's mail, whatever the address says.
    expect(mailboxes.list.mock.calls.every(([id]) => id === PERSONAL)).toBe(true);
  });

  it('disconnects an account from Manage after a confirmation', async () => {
    external.connections.mockResolvedValue([connection({ id: 1, mailbox_id: 41 })]);
    external.disconnect.mockResolvedValue(undefined);
    mailboxes.list.mockResolvedValue([mailbox(41, 'me@gmail.com', { origin: 'connected' })]);
    renderWith(<AccountsPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Manage me@gmail.com' }));
    const dialog = await screen.findByRole('dialog', { name: 'me@gmail.com' });
    expect(within(dialog).getByRole('link', { name: 'Open in inbox' })).toHaveAttribute(
      'href',
      `/console/mailboxes?org=${PERSONAL}&box=41`
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    expect(external.disconnect).not.toHaveBeenCalled();
    fireEvent.click(
      within(within(dialog).getByRole('group')).getByRole('button', { name: 'Disconnect' })
    );
    await waitFor(() => expect(external.disconnect).toHaveBeenCalledWith(PERSONAL, 1));
  });

  it('reconnects a provider sign-in and comes back to this page', async () => {
    external.connections.mockResolvedValue([connection({ id: 1, status: 'needs_reconnect' })]);
    external.start.mockResolvedValue({
      authorization_url: 'https://accounts.example.com/auth?state=s1',
      expires_at: '2026-12-21T10:10:00Z',
    });
    renderWith(<AccountsPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Reconnect me@gmail.com' }));
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(external.start).toHaveBeenCalledWith(PERSONAL, { connection_id: 1 });
    expect(
      JSON.parse(window.sessionStorage.getItem('zmail.externalMailAuthorization.s1') ?? 'null')
    ).toMatchObject({ organizationId: PERSONAL, connectionId: 1, returnTo: 'accounts' });
  });

  it('claims the free address into the personal space and stays on the page', async () => {
    free.availability.mockResolvedValue({
      address: 'ada@zmail.im',
      local_part: 'ada',
      domain: 'zmail.im',
      status: 'available',
      suggestions: [],
    });
    free.claim.mockResolvedValue(mailbox(43, 'ada@zmail.im'));
    renderWith(<AccountsPage />);

    fireEvent.change(await screen.findByLabelText('Choose your address'), {
      target: { value: 'ada' },
    });
    await screen.findByText('ada@zmail.im is available');
    fireEvent.click(screen.getByRole('button', { name: 'Claim free address' }));
    await waitFor(() =>
      expect(free.claim).toHaveBeenCalledWith(PERSONAL, { local_part: 'ada', domain: 'zmail.im' })
    );
    expect(router.push).not.toHaveBeenCalled();
  });

  it('keeps the Zmail addresses on screen when connected accounts fail to load', async () => {
    external.connections.mockRejectedValue(new Error('down'));
    mailboxes.list.mockResolvedValue([mailbox(43, 'ada@zmail.im')]);
    renderWith(<AccountsPage />);

    expect(
      await screen.findByText('Your connected accounts could not be loaded.')
    ).toBeInTheDocument();
    expect(await rowOf('ada@zmail.im')).toBeInTheDocument();
  });

  it('offers a retry once the personal space could not be opened', async () => {
    organizations.list.mockResolvedValue({ items: [organization(TEAM, 'team')] });
    organizations.ensurePersonal.mockRejectedValue(new Error('refused'));
    renderWith(
      <>
        <ConsoleSpaces />
        <AccountsPage />
      </>
    );

    const retry = await screen.findByRole('button', { name: 'Open personal space' });
    expect(
      screen.getByText('Your personal space could not be opened. Try again.')
    ).toBeInTheDocument();
    organizations.ensurePersonal.mockResolvedValue(organization(PERSONAL, 'personal'));
    organizations.list.mockResolvedValue({
      items: [organization(TEAM, 'team'), organization(PERSONAL, 'personal')],
    });
    fireEvent.click(retry);
    await waitFor(() => expect(mailboxes.list).toHaveBeenCalled());
  });
});

describe('connect page', () => {
  it('picks the provider sign-in from the address', async () => {
    renderWith(<ConnectAccountPage />);
    const email = await screen.findByLabelText('Email address');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Gmail Sign in with Google/u })).toBeEnabled();
    expect(screen.getByRole('button', { name: /iCloud App password/u })).toBeEnabled();

    fireEvent.change(email, { target: { value: 'me@gmail.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      screen.getByRole('heading', { level: 1, name: 'Before you connect Gmail' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('Only you can read this mail. No team can see it.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/removed when you leave the team/u)).toBeNull();
  });

  it('binds an app password account, then returns to the accounts', async () => {
    external.bindCredentials.mockResolvedValue({
      outcome: 'created',
      connection: connection({ id: 9, provider: 'imap' }),
    });
    renderWith(<ConnectAccountPage />);
    fireEvent.click(await screen.findByRole('button', { name: /iCloud App password/u }));
    fireEvent.change(await screen.findByLabelText('Username'), {
      target: { value: 'me@icloud.com' },
    });
    fireEvent.change(screen.getByLabelText('App password'), { target: { value: 'abcd-efgh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(`/console/accounts?org=${PERSONAL}`)
    );
    expect(external.bindCredentials).toHaveBeenCalledWith(
      PERSONAL,
      expect.objectContaining({ host: 'imap.mail.me.com', username: 'me@icloud.com' })
    );
  });

  it('opens on the form of the account being restored', async () => {
    window.history.replaceState(null, '', `/console/accounts/connect?org=${PERSONAL}&connection=2`);
    external.connections.mockResolvedValue([
      connection({ id: 2, provider: 'imap', account_address: 'me@icloud.com', status: 'revoked' }),
    ]);
    renderWith(<ConnectAccountPage />);
    expect(
      await screen.findByText('Sign in again with the same login to restore me@icloud.com.')
    ).toBeInTheDocument();
  });

  it('says so when nothing can be connected', async () => {
    external.connectors.mockResolvedValue([]);
    renderWith(<ConnectAccountPage />);
    expect(await screen.findByText('No providers to connect')).toBeInTheDocument();
  });
});

describe('accounts copy', () => {
  it('has every English key in Simplified Chinese', () => {
    expect(keysOf(zhMailbox.accounts).sort()).toEqual(keysOf(enMailbox.accounts).sort());
  });
});

function keysOf(value: unknown, prefix = ''): string[] {
  if (typeof value === 'string') return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    keysOf(child, `${prefix}.${key}`)
  );
}

async function rowOf(address: string): Promise<HTMLElement> {
  const row = (await screen.findByText(address)).closest('tr');
  if (!row) throw new Error(`no row for ${address}`);
  return row;
}

function organization(id: number, kind: 'personal' | 'team') {
  return { id, name: kind, slug: kind, kind, role: 'owner' };
}

function connection(overrides: Partial<ExternalMailConnection>): ExternalMailConnection {
  return {
    id: 1,
    provider: 'gmail',
    account_address: 'me@gmail.com',
    mailbox_id: 41,
    status: 'active',
    last_synced_at: '2026-12-20T08:00:00Z',
    last_error_code: null,
    created_at: '2026-12-19T08:00:00Z',
    ...overrides,
  };
}

function mailbox(
  id: number,
  address: string,
  { origin = 'zmail', send = true }: { origin?: Mailbox['origin']; send?: boolean } = {}
): Mailbox {
  return {
    id,
    address,
    display_name: '',
    type: 'personal',
    origin,
    owner_user_id: 5,
    awaiting_handover: false,
    sealed_before: null,
    webhooks_enabled: false,
    access: {
      view: true,
      send,
      manage_members: false,
      administer: false,
      see_history: false,
      organize: true,
    },
    unread_count: 0,
    created_at: '2026-12-01T00:00:00Z',
    role_id: null,
  };
}

function options(overrides: Partial<PublicMailboxOptions> = {}): PublicMailboxOptions {
  return {
    enabled: true,
    domains: ['zmail.im'],
    min_local_length: 3,
    limit_per_user: 1,
    claimed_count: 0,
    claimed_address: null,
    claimed_organization_id: null,
    claimed_mailbox_id: null,
    daily_send_limit_new: 10,
    daily_send_limit: 30,
    max_recipients_new: 5,
    max_recipients: 20,
    ...overrides,
  };
}

function renderWith(children: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en-US" messages={messages as unknown as AbstractIntlMessages}>
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
