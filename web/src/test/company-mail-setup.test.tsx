import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CompanyMailSetup } from '@/features/mailbox/components/setup/company-mail-setup';
import type {
  InboxItem,
  MailDomain,
  Mailbox,
  MemberImportInput,
  MemberImportResult,
} from '@/features/mailbox/types';
import { ApiErrorCode } from '@/http/codes';
import { ApiError } from '@/http/request';
import { ownDNSDomain, ownDNSRecords, setupMailbox } from '@/test/fixtures/mail-setup';
import { createTestUrl, renderSetup } from '@/test/fixtures/setup-harness';

const server = vi.hoisted(() => ({
  role: 'owner',
  enabled: true,
  domains: [] as unknown[],
  mailboxes: [] as unknown[],
  inbound: [] as unknown[],
  outbound: [] as unknown[],
}));
const service = vi.hoisted(() => ({
  domains: vi.fn(),
  mailDomains: vi.fn(),
  list: vi.fn(),
  listInbox: vi.fn(),
  previewMailDomain: vi.fn(),
  connectMailDomain: vi.fn(),
  refreshMailDomain: vi.fn(),
  enableReceiving: vi.fn(),
  create: vi.fn(),
  setPendingMember: vi.fn(),
  members: vi.fn(),
  message: vi.fn(),
  send: vi.fn(),
  listDnsRecords: vi.fn(),
}));
const admin = vi.hoisted(() => ({ importMembers: vi.fn() }));
const nav = vi.hoisted(() => ({ url: null as unknown }));

vi.mock('next/navigation', () => {
  const url = () => nav.url as ReturnType<typeof createTestUrl>;
  return {
    usePathname: () => '/console/admin/setup',
    useSearchParams: () => url().useSearchParams(),
    useRouter: () => ({
      push: (href: string) => url().push(href),
      replace: (href: string) => url().push(href),
    }),
  };
});
vi.mock('@/features/mailbox/services/mailbox-service', () => ({ mailboxService: service }));
vi.mock('@/features/mailbox/services/mailbox-admin-service', () => ({
  mailboxAdminService: admin,
}));
vi.mock('@/features/setting/hooks/use-settings', () => ({
  useUserSettings: () => ({ data: [], isPending: false }),
}));
vi.mock('@/features/auth/store/auth-store', () => ({
  useCurrentUser: () => ({ id: '1', name: 'Ada', email: 'ada@example.com' }),
}));
vi.mock('@/features/organization/hooks/use-organizations', () => ({
  useOrganizations: () => ({
    data: { items: [{ id: 4, name: 'Acme', kind: 'team', role: server.role }] },
    isPending: false,
    error: null,
  }),
  useOrganizationMembers: () => ({
    data: {
      items: [
        { user_id: 1, username: 'ada', role: 'owner' },
        { user_id: 2, username: 'ben', nickname: 'Ben', role: 'member' },
      ],
    },
    isPending: false,
  }),
}));

const now = '2026-12-20T10:00:00Z';
const verified = (overrides: Partial<MailDomain> = {}) =>
  ownDNSDomain({
    status: 'verified',
    verified_at: now,
    records: ownDNSRecords('ok'),
    ...overrides,
  });

function inboxItem(id: number, overrides: Partial<InboxItem> = {}) {
  return {
    id,
    mailbox_id: 40,
    mailbox_address: 'support@acme.example',
    direction: 'inbound',
    status: 'received',
    from: { name: 'Ana', address: 'ana@outside.example' },
    to: ['support@acme.example'],
    subject: 'Opening hours',
    snippet: 'Are you open on Sunday?',
    created_at: now,
    ...overrides,
  };
}

function importResult(
  input: MemberImportInput,
  outcome: (email: string, index: number) => Record<string, unknown> = () => ({})
): MemberImportResult {
  const rows = input.rows.map((row, index) => ({
    row: index + 1,
    email: row.email,
    address: `${row.mailbox}@${input.domain}`,
    status: input.dryRun ? 'valid' : 'invited',
    skip_reason: null,
    error_code: null,
    mailbox_id: input.dryRun ? null : 50 + index,
    invitation_id: null,
    email_send_status: input.dryRun ? null : 'accepted_by_provider',
    welcome_mail_status: null,
    welcome_mail_error_code: null,
    ...outcome(row.email, index),
  }));
  return {
    dry_run: input.dryRun,
    total: rows.length,
    valid: 0,
    invited: 0,
    created: 0,
    skipped: 0,
    failed: 0,
    welcome_mails_queued: 0,
    welcome_mails_failed: 0,
    rows,
  } as MemberImportResult;
}

const url = createTestUrl();
nav.url = url;

const open = (search = 'org=4') => {
  url.set(search);
  return renderSetup(<CompanyMailSetup />);
};
// The steps load on demand, and the first import of one can take a while on a busy machine.
const title = (name: string | RegExp) =>
  screen.findByRole('heading', { level: 1, name }, { timeout: 20_000 });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(server, {
    role: 'owner',
    enabled: true,
    domains: [],
    mailboxes: [],
    inbound: [],
    outbound: [],
  });
  service.domains.mockImplementation(async () => [
    { domain: 'zmail.example', kind: 'shared', custom_domains_enabled: server.enabled },
  ]);
  service.mailDomains.mockImplementation(async () => server.domains);
  service.list.mockImplementation(async () => server.mailboxes);
  service.listInbox.mockImplementation(async (_org: number, filters: { view: string }) => ({
    items: filters.view === 'sent' ? server.outbound : server.inbound,
    meta: { next_cursor: null },
  }));
  service.refreshMailDomain.mockImplementation(async () => server.domains[0]);
  service.members.mockResolvedValue([
    { user_id: 1, permission: 'manage' },
    { user_id: 2, permission: 'send' },
  ]);
  service.create.mockImplementation(async (_org: number, input: { local_part: string }) => {
    const mailbox = setupMailbox(40, `${input.local_part}@acme.example`);
    server.mailboxes = [...server.mailboxes, mailbox];
    return mailbox;
  });
  service.setPendingMember.mockResolvedValue({});
  admin.importMembers.mockImplementation(async (_org: number, input: MemberImportInput) =>
    importResult(input)
  );
});

describe('opening the setup', () => {
  it('starts with the domain for a new team', async () => {
    open();
    expect(await title('What’s your company’s domain?')).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 4 · Domain')).toBeInTheDocument();
  });

  it.each<[string, MailDomain, Mailbox[], RegExp]>([
    ['the records', ownDNSDomain(), [], /Add these records where you manage acme\.example/u],
    ['the check', ownDNSDomain({ dns_mode: 'cloudflare_operator' }), [], /Checking acme/u],
    ['the mailboxes', verified(), [], /Who needs an email address/u],
    [
      'the test',
      verified(),
      [setupMailbox(40, 'support@acme.example')],
      /Try it with a real email/u,
    ],
  ])('resumes at %s for any admin, from server data alone', async (_name, domain, boxes, name) => {
    server.role = 'admin';
    server.domains = [domain];
    server.mailboxes = boxes;
    open();
    expect(await title(name)).toBeInTheDocument();
    expect(service.connectMailDomain).not.toHaveBeenCalled();
  });

  it('opens on the end once mail came in from outside and an answer went out', async () => {
    server.domains = [verified()];
    server.mailboxes = [setupMailbox(40, 'support@acme.example')];
    server.inbound = [inboxItem(7)];
    server.outbound = [
      inboxItem(8, { direction: 'outbound', status: 'sent', to: ['ana@outside.example'] }),
    ];
    open();
    expect(await title('acme.example is up and running')).toBeInTheDocument();
    expect(await screen.findByText('2 people can answer support@acme.example.')).toBeVisible();
  });

  it('says what is not done instead of celebrating', async () => {
    server.domains = [verified()];
    server.mailboxes = [setupMailbox(40, 'me@acme.example', 'personal')];
    open('org=4&domain=9&step=done');
    expect(await title('Almost done: 3 left')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Finish the test' })).toBeInTheDocument();
  });

  it('explains why a link to a later step lands earlier', async () => {
    server.domains = [ownDNSDomain()];
    open('org=4&domain=9&step=mailboxes');
    expect(await title(/Add these records/u)).toBeInTheDocument();
    expect(screen.getByText(/That step needs something else first/u)).toBeInTheDocument();
  });

  it('tells a member whom to ask', async () => {
    server.role = 'member';
    open();
    expect(
      screen.getByText('Ask a team owner or admin to set up company email.')
    ).toBeInTheDocument();
    expect(screen.getByText('ada')).toBeInTheDocument();
    expect(service.mailDomains).not.toHaveBeenCalled();
  });

  it('says so where the server has no company domains', async () => {
    server.enabled = false;
    open();
    expect(await title(/aren’t available here/u)).toBeInTheDocument();
  });
});

describe('the domain and who receives its mail', () => {
  const enter = async (value: string) => {
    fireEvent.change(await screen.findByLabelText('Company domain'), { target: { value } });
    press('Continue');
  };

  it('takes the domain out of an address and turns public mail services away', async () => {
    open();
    await enter('alice@gmail.com');
    expect(await screen.findByText(/gmail\.com is a public email service/u)).toBeInTheDocument();
    expect(service.previewMailDomain).not.toHaveBeenCalled();
  });

  it('keeps a taken name on the field', async () => {
    service.previewMailDomain.mockRejectedValue(
      new ApiError('taken', ApiErrorCode.MAILBOX_DOMAIN_TAKEN, 409)
    );
    open();
    await enter('acme.example');
    await waitFor(() => expect(screen.getByLabelText('Company domain')).toBeInvalid());
    expect(screen.queryByText(/What we found/u)).not.toBeInTheDocument();
  });

  it.each([
    [
      'an empty list',
      () =>
        service.previewMailDomain.mockResolvedValue({
          name: 'acme.example',
          apex: 'acme.example',
          existing_mx: [],
          suggested_capability: 'send_receive',
        }),
    ],
    ['a failed lookup', () => service.previewMailDomain.mockRejectedValue(new Error('offline'))],
  ])('asks after %s and receives here only after a clear no', async (_name, prepare) => {
    prepare();
    service.connectMailDomain.mockImplementation(async () => {
      const connected = ownDNSDomain({ records: ownDNSRecords().slice(0, 1) });
      server.domains = [connected];
      return connected;
    });
    open();
    await enter('https://www.acme.example/');
    expect(await title('What we found for acme.example')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect acme.example' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    press('Connect acme.example');
    expect(await title(/Add these records/u)).toBeInTheDocument();
    expect(service.connectMailDomain).toHaveBeenCalledWith(4, {
      name: 'acme.example',
      capability: 'send_receive',
    });
    expect(screen.getByText(/Part 1 of 2/u)).toBeInTheDocument();
    expect(url.read().get('domain')).toBe('9');
  });
});

describe('the records', () => {
  it('folds what is found, shows an edit side by side, and passes on only public facts', async () => {
    const records = ownDNSRecords().map((record, index) =>
      index === 0
        ? { ...record, status: 'ok' as const }
        : index === 7
          ? { ...record, status: 'conflict' as const, found: 'v=spf1 include:old.example ~all' }
          : record
    );
    server.domains = [ownDNSDomain({ records })];
    open();
    await title(/Add these records/u);
    expect(screen.getByText('1 record is found')).toBeInTheDocument();
    expect(screen.queryByText('Proves the domain is yours')).not.toBeInTheDocument();
    expect(screen.getByText('v=spf1 include:old.example ~all')).toBeInTheDocument();
    expect(screen.getByText(/Don’t add a second one/u)).toBeInTheDocument();
    press('Show');
    expect(screen.getByText('Proves the domain is yours')).toBeInTheDocument();

    press('Ask a colleague to add them');
    const text = (await screen.findByLabelText('Instructions')) as HTMLTextAreaElement;
    expect(text.value).toContain('Don’t remove the existing MX records yet');
    expect(text.value).toContain('Ask Ada, ada@example.com');
    expect(text.value).not.toMatch(/invite|token=|Ben/iu);
  });

  it('names the DNS host it found and writes the records its way', async () => {
    server.domains = [ownDNSDomain({ records: ownDNSRecords().slice(0, 2) })];
    service.previewMailDomain.mockResolvedValue({
      name: 'acme.example',
      apex: 'acme.example',
      existing_mx: [],
      suggested_capability: 'send_receive',
      detected_dns_provider: 'huawei_cloud',
      has_cname_conflict: false,
    });
    open();
    expect(await title('Add these records at Huawei Cloud')).toBeInTheDocument();
    expect(screen.getByText(/Found from its name servers/u)).toBeInTheDocument();
    expect(screen.getByText(/leave the host empty instead of typing @/u)).toBeInTheDocument();
    expect(screen.getByText('(leave empty)')).toBeInTheDocument();
    expect(screen.getByText('10 inbound-smtp.eu-west-1.amazonaws.com')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Huawei Cloud help page/u })).toHaveAttribute(
      'href',
      expect.stringMatching(/^https:\/\/support\.huaweicloud\.com\//u)
    );

    press('Ask a colleague to add them');
    const text = (await screen.findByLabelText('Instructions')) as HTMLTextAreaElement;
    expect(text.value).toContain('The DNS of this domain is at Huawei Cloud.');
    expect(text.value).toContain('Host: (leave empty)');
  });

  it('asks where the DNS is when it could not tell', async () => {
    server.domains = [ownDNSDomain({ records: ownDNSRecords().slice(0, 2) })];
    service.previewMailDomain.mockRejectedValue(new Error('lookup failed'));
    open();
    expect(await title(/Add these records where you manage acme\.example/u)).toBeInTheDocument();
    expect(await screen.findByText(/We couldn’t tell/u)).toBeInTheDocument();
    expect(screen.getByText(/Some consoles want it empty/u)).toBeInTheDocument();
  });

  it('shows new name servers only after the copied records were checked', async () => {
    const zone = {
      id: 3,
      name: 'acme.example',
      status: 'pending' as const,
      name_servers: ['ada.ns.example', 'bob.ns.example'],
      original_name_servers: [],
      activated_at: null,
      last_checked_at: null,
      created_at: now,
    };
    service.listDnsRecords.mockResolvedValue([]);
    server.domains = [ownDNSDomain({ dns_mode: 'cloudflare_managed', zone, records: [] })];
    open();
    await title('Change the name servers of acme.example');
    expect(screen.queryByText('ada.ns.example')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'I’ve changed them' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByText('ada.ns.example')).toBeInTheDocument();
    press('I’ve changed them');
    expect(await title('Checking acme.example')).toBeInTheDocument();
    expect(service.refreshMailDomain).not.toHaveBeenCalled();
  });

  it('checks while the page is open and goes on once the domain is ready', async () => {
    server.domains = [ownDNSDomain()];
    open('org=4&domain=9&step=check');
    await title('Checking acme.example');
    await waitFor(() => expect(service.refreshMailDomain).toHaveBeenCalledWith(4, 9, 'checks'));
    service.refreshMailDomain.mockImplementation(async () => {
      server.domains = [verified()];
      return server.domains[0];
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check now' })).toBeEnabled());
    press('Check now');
    expect(await title('acme.example is ready')).toBeInTheDocument();
    press('Continue');
    expect(await title('Who needs an email address?')).toBeInTheDocument();
  });
});

describe('the mailboxes', () => {
  const paste = async (value: string) => {
    await title('Who needs an email address?');
    fireEvent.change(screen.getByLabelText(/Paste a list/u), { target: { value } });
  };

  it('checks the list, creates everything, and gives both joined and invited people access', async () => {
    server.domains = [verified()];
    open();
    await paste('Bob Li, bob@example.org, bob\nmia@acme.example');
    expect(screen.getByText(/Use an address they can open today/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check the list' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Current email of person 2'), {
      target: { value: 'mia@example.net' },
    });
    press('Check the list');
    const create = await screen.findByRole('button', {
      name: 'Create 3 mailboxes and send 2 invitations',
    });
    expect(admin.importMembers).toHaveBeenCalledTimes(1);
    expect(service.create).not.toHaveBeenCalled();

    fireEvent.click(create);
    expect(await title('Try it with a real email')).toBeInTheDocument();
    expect(admin.importMembers).toHaveBeenLastCalledWith(
      4,
      expect.objectContaining({ dryRun: false, domain: 'acme.example' })
    );
    expect(service.create).toHaveBeenCalledWith(4, {
      local_part: 'support',
      domain: 'acme.example',
      type: 'shared',
      members: [
        { user_id: 1, permission: 'manage' },
        { user_id: 2, permission: 'send' },
      ],
    });
    expect(service.setPendingMember.mock.calls).toEqual([
      [4, 40, 'bob@example.org', 'send'],
      [4, 40, 'mia@example.net', 'send'],
    ]);
  });

  it('keeps what worked and sends only the rest again', async () => {
    server.domains = [verified()];
    admin.importMembers.mockImplementation(async (_org: number, input: MemberImportInput) =>
      importResult(input, email =>
        !input.dryRun && email === 'mia@example.net' && admin.importMembers.mock.calls.length < 3
          ? { status: 'failed', error_code: ApiErrorCode.MAILBOX_DOMAIN_PROVIDER_FAILED }
          : {}
      )
    );
    open();
    await paste('bob@example.org\nmia@example.net');
    press('Check the list');
    fireEvent.click(await screen.findByRole('button', { name: /^Create 3 mailboxes/u }));
    expect(await screen.findByText(/Some of it didn’t work/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create 1 mailbox and send 1 invitation' }));
    expect(await title('Try it with a real email')).toBeInTheDocument();
    const last = admin.importMembers.mock.calls.at(-1)?.[1] as MemberImportInput;
    expect(last.rows.map(row => row.email)).toEqual(['mia@example.net']);
    expect(service.create).toHaveBeenCalledTimes(1);
  });
});

describe('the real test', () => {
  beforeEach(() => {
    server.domains = [verified()];
    server.mailboxes = [setupMailbox(40, 'support@acme.example')];
    server.inbound = [inboxItem(7, { subject: 'Old mail' })];
    server.outbound = [];
    service.message.mockImplementation(async () => ({
      ...inboxItem(12),
      message_id: '<m12@outside.example>',
    }));
  });

  const arrive = async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      open('org=4&domain=9&step=test');
      await title('Try it with a real email');
      await waitFor(() => expect(service.listInbox).toHaveBeenCalled());
      expect(screen.getByText('Watching for your email…')).toBeInTheDocument();
      server.inbound = [
        inboxItem(9, { subject: 'From us', from: { name: '', address: 'bob@acme.example' } }),
        inboxItem(7, { subject: 'Old mail' }),
      ];
      await act(() => vi.advanceTimersByTimeAsync(6_000));
      expect(screen.queryByText('From us')).not.toBeInTheDocument();
      server.inbound = [inboxItem(12), ...server.inbound];
      await act(() => vi.advanceTimersByTimeAsync(6_000));
    } finally {
      vi.useRealTimers();
    }
    expect(await title('It’s here. Now reply to it.')).toBeInTheDocument();
    expect(screen.getByText('Opening hours')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send reply' })).toBeEnabled());
  };

  it('waits for new mail from outside, then sends the reply in its conversation', async () => {
    service.send.mockResolvedValue({ status: 'sent' });
    await arrive();
    press('Send reply');
    expect(
      await screen.findByText('Sent. support@acme.example can receive and send.')
    ).toBeInTheDocument();
    expect(service.send).toHaveBeenCalledWith(
      4,
      40,
      expect.objectContaining({
        to: ['ana@outside.example'],
        subject: 'Re: Opening hours',
        in_reply_to: '<m12@outside.example>',
      })
    );
  });

  it('does not call a queued reply sent', async () => {
    service.send.mockResolvedValue({ status: 'queued' });
    await arrive();
    press('Send reply');
    expect(await screen.findByText(/waiting to go out/u)).toBeInTheDocument();
    expect(screen.queryByText(/can receive and send/u)).not.toBeInTheDocument();
  });

  it('names the colleagues who can answer', async () => {
    await arrive();
    const aside = within(screen.getByRole('complementary'));
    expect(await aside.findByText(/Ben can answer from this mailbox/u)).toBeInTheDocument();
  });
});

describe('mail that arrives elsewhere today', () => {
  const elsewhere = {
    name: 'acme.example',
    apex: 'acme.example',
    existing_mx: ['mxbiz1.qq.com', 'mxbiz2.qq.com'],
    suggested_capability: 'send_only',
  };
  const sendOnly = () =>
    verified({
      capability: 'send_only',
      records: ownDNSRecords('ok').filter(record => record.purpose !== 'receiving'),
    });
  beforeEach(() => {
    service.previewMailDomain.mockResolvedValue(elsewhere);
  });

  const tick = (name: RegExp) => fireEvent.click(screen.getByRole('checkbox', { name }));

  it('connects for sending only and says the current mail stays', async () => {
    service.connectMailDomain.mockImplementation(async () => {
      const connected = ownDNSDomain({ capability: 'send_only' });
      server.domains = [connected];
      return connected;
    });
    open();
    fireEvent.change(await screen.findByLabelText('Company domain'), {
      target: { value: 'acme.example' },
    });
    press('Continue');
    expect(
      await screen.findByText(/Tencent Exmail receives mail for acme\.example today/u)
    ).toBeInTheDocument();
    expect(screen.getByText('We’ll leave your current mail alone')).toBeInTheDocument();
    press('Connect acme.example');
    await waitFor(() =>
      expect(service.connectMailDomain).toHaveBeenCalledWith(4, {
        name: 'acme.example',
        capability: 'send_only',
      })
    );
    expect(service.enableReceiving).not.toHaveBeenCalled();
  });

  it('cannot switch without a mailbox', async () => {
    server.domains = [sendOnly()];
    open('org=4&domain=9&step=switch');
    expect(await title('Switch incoming mail to Zmail')).toBeInTheDocument();
    expect(
      screen.getByText('Create your mailboxes first, or mail will bounce.')
    ).toBeInTheDocument();
    const start = screen.getByRole('button', { name: 'Start switching' });
    expect(start).toBeDisabled();
    fireEvent.click(start);
    expect(service.enableReceiving).not.toHaveBeenCalled();
    press('Create mailboxes');
    expect(await title('Who needs an email address?')).toBeInTheDocument();
  });

  it('creates mailboxes only after the list of addresses is confirmed, then offers the switch', async () => {
    server.domains = [sendOnly()];
    open();
    await title('Who needs an email address?');
    const create = screen.getByRole('button', { name: /^Create 1 shared mailbox/u });
    expect(create).toBeDisabled();
    tick(/I’ve listed every address we still use/u);
    expect(create).toBeEnabled();
    fireEvent.click(create);
    expect(await title('Switch incoming mail to Zmail')).toBeInTheDocument();
    expect(service.enableReceiving).not.toHaveBeenCalled();
  });

  it('switches only when everything is confirmed, then shows what to delete and add', async () => {
    server.domains = [sendOnly()];
    server.mailboxes = [setupMailbox(40, 'support@acme.example')];
    service.enableReceiving.mockImplementation(async () => {
      const switching = ownDNSDomain({
        verified_at: now,
        last_error_code: 'domain.dns_drift',
        last_error: 'a record changed',
        records: ownDNSRecords('ok').map(record =>
          record.purpose === 'receiving' ? { ...record, status: 'missing' as const } : record
        ),
      });
      server.domains = [switching];
      return switching;
    });
    open();
    expect(await title('Switch incoming mail to Zmail')).toBeInTheDocument();
    expect(await screen.findByText('mxbiz1.qq.com')).toBeInTheDocument();
    const start = screen.getByRole('button', { name: 'Start switching' });
    const saved = screen.getByRole('checkbox', { name: /saved my current MX records/u });
    expect(saved).toBeDisabled();
    tick(/I’ve listed every address we still use/u);
    tick(/new mail will move from Tencent Exmail to Zmail/u);
    fireEvent.change(screen.getByLabelText('Type the domain to confirm'), {
      target: { value: 'acme.example' },
    });
    expect(start).toBeDisabled();
    const copied = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: copied },
    });
    press('Copy records');
    await waitFor(() => expect(start).toBeEnabled());
    expect(copied).toHaveBeenCalledWith(expect.stringContaining('mxbiz2.qq.com'));
    fireEvent.change(screen.getByLabelText('Type the domain to confirm'), {
      target: { value: 'acme.exampl' },
    });
    expect(start).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Type the domain to confirm'), {
      target: { value: 'ACME.example' },
    });
    fireEvent.click(start);

    expect(await title('Finish the switch for acme.example')).toBeInTheDocument();
    expect(service.enableReceiving).toHaveBeenCalledTimes(1);
    expect(service.enableReceiving).toHaveBeenCalledWith(4, 9);
    expect(screen.getByText('mxbiz1.qq.com')).toBeInTheDocument();
    expect(screen.getByText('inbound-smtp.eu-west-1.amazonaws.com')).toBeInTheDocument();
    expect(
      screen.getByText(/Keep Tencent Exmail running for at least 7 days/u)
    ).toBeInTheDocument();
    press('Ask a colleague to do it');
    const text = (await screen.findByLabelText('Instructions')) as HTMLTextAreaElement;
    expect(text.value).toContain('MX records to delete: mxbiz1.qq.com, mxbiz2.qq.com');
    expect(text.value).not.toContain('Don’t remove the existing MX records');
  });
});
