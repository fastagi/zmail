import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import '@/i18n';
import { MailProvidersPage } from '@/features/mail-providers/components/mail-providers-page';
import type {
  OperatorMailProviders,
  OperatorMailProviderTestSend,
} from '@/features/mail-providers/types';
import { missingProvidersForPolicy } from '@/features/mail-providers/types';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });
}

function failure(status: number, errorCode: string) {
  return json({ code: status, message: 'failed', error_code: errorCode }, status);
}

function withQueryClient(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const sesStatus: OperatorMailProviders = {
  default_provider: 'ses',
  sending_domain: 'mail.example.com',
  providers: [
    { provider: 'cloudflare', configured: false, default: false },
    {
      provider: 'ses',
      configured: true,
      default: true,
      region: 'us-east-1',
      endpoint_host: 'email.us-east-1.amazonaws.com',
      configuration_set: '',
      sns_events_configured: false,
    },
  ],
};

function testSendResult(
  overrides: Partial<OperatorMailProviderTestSend>,
): OperatorMailProviderTestSend {
  return {
    provider: 'ses',
    from: 'noreply@mail.example.com',
    to: 'ops@example.org',
    outcome: 'accepted',
    message_id: '0100018c-abc',
    provider_code: '',
    provider_status: 0,
    sent_at: '2026-12-09T10:00:00Z',
    ...overrides,
  };
}

/** Routes the status read and the test send to separate answers. */
function stubFetch(testSend: () => Response, status: OperatorMailProviders = sesStatus) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/v1/operator/mail-providers/test-sends') && init?.method === 'POST') {
      return Promise.resolve(testSend());
    }
    return Promise.resolve(json({ code: 0, message: 'success', data: status }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function sendTest(to = 'ops@example.org') {
  fireEvent.change(await screen.findByLabelText('Recipient'), { target: { value: to } });
  fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
}

describe('MailProvidersPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows which providers are configured with SES settings and setup variables', async () => {
    stubFetch(() => json({}));
    render(withQueryClient(<MailProvidersPage />));

    expect(await screen.findByText('email.us-east-1.amazonaws.com')).toBeInTheDocument();
    expect(screen.getByText('us-east-1')).toBeInTheDocument();
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(screen.getByText('Configured')).toBeInTheDocument();
    expect(screen.getByText('Not configured')).toBeInTheDocument();
    expect(screen.getByText('Not wired')).toBeInTheDocument();
    expect(screen.getByText('MAILBOX_CLOUDFLARE_API_TOKEN')).toBeInTheDocument();
    expect(screen.queryByText('Outbound mail is not delivered')).not.toBeInTheDocument();
  });

  it('sends a test through the default provider and shows the message ID', async () => {
    const fetchMock = stubFetch(() =>
      json({ code: 0, message: 'success', data: testSendResult({}) }),
    );
    render(withQueryClient(<MailProvidersPage />));
    await sendTest();

    expect(
      await screen.findByText('Amazon SES accepted the message for ops@example.org'),
    ).toBeInTheDocument();
    expect(screen.getByText('Message ID: 0100018c-abc')).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/test-sends'));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ provider: 'ses', to: 'ops@example.org' });
  });

  it('explains an SES identity rejection', async () => {
    stubFetch(() =>
      json({
        code: 0,
        message: 'success',
        data: testSendResult({
          outcome: 'rejected',
          message_id: '',
          provider_code: 'ses.message_rejected',
          provider_status: 400,
        }),
      }),
    );
    render(withQueryClient(<MailProvidersPage />));
    await sendTest();

    expect(await screen.findByText('Amazon SES refused the message')).toBeInTheDocument();
    expect(screen.getByText(/not a verified SES identity/)).toBeInTheDocument();
    expect(screen.getByText('Provider code: ses.message_rejected (HTTP 400)')).toBeInTheDocument();
  });

  it('validates the recipient before sending', async () => {
    const fetchMock = stubFetch(() => json({}));
    render(withQueryClient(<MailProvidersPage />));
    await sendTest('not-an-address');

    expect(await screen.findByText('Enter one email address.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/test-sends'))).toBe(false);
  });

  it('reports an unconfigured provider refusal', async () => {
    stubFetch(() => failure(409, 'MAILBOX.PROVIDER_NOT_CONFIGURED'));
    render(withQueryClient(<MailProvidersPage />));
    await sendTest();

    expect(
      await screen.findByText('This provider is not configured on the instance.'),
    ).toBeInTheDocument();
  });

  it('says nothing is delivered and offers no test without configured providers', async () => {
    stubFetch(() => json({}), {
      default_provider: 'log',
      sending_domain: 'mail.localhost',
      providers: [
        { provider: 'cloudflare', configured: false, default: false },
        {
          provider: 'ses',
          configured: false,
          default: false,
          region: '',
          endpoint_host: '',
          configuration_set: '',
          sns_events_configured: false,
        },
      ],
    });
    render(withQueryClient(<MailProvidersPage />));

    expect(await screen.findByText('Outbound mail is not delivered')).toBeInTheDocument();
    expect(
      screen.getByText('No provider is configured, so there is nothing to test yet.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send test' })).not.toBeInTheDocument();
    expect(screen.getByText('MAILBOX_SES_SECRET_ACCESS_KEY')).toBeInTheDocument();
  });

  it('shows the capability refusal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(failure(403, 'OPERATOR.CAPABILITY_REQUIRED'))),
    );
    render(withQueryClient(<MailProvidersPage />));
    expect(await screen.findByText('Mail provider status is not available')).toBeInTheDocument();
  });
});

describe('missingProvidersForPolicy', () => {
  const status = (
    defaultProvider: string,
    cloudflare: boolean,
    ses: boolean,
  ): OperatorMailProviders => ({
    default_provider: defaultProvider,
    sending_domain: 'mail.example.com',
    providers: [
      { provider: 'cloudflare', configured: cloudflare, default: defaultProvider === 'cloudflare' },
      { provider: 'ses', configured: ses, default: defaultProvider === 'ses' },
    ],
  });

  it('checks the default transport for the cloudflare and failover policies', () => {
    expect(missingProvidersForPolicy('cloudflare', status('ses', false, true))).toEqual([]);
    expect(missingProvidersForPolicy('cloudflare', status('cloudflare', false, true))).toEqual([
      'cloudflare',
    ]);
    expect(
      missingProvidersForPolicy('cloudflare_then_ses', status('cloudflare', false, true)),
    ).toEqual(['cloudflare']);
    expect(missingProvidersForPolicy('cloudflare', status('log', false, false))).toEqual([]);
  });

  it('needs SES for the ses policy and any provider for rotation', () => {
    expect(missingProvidersForPolicy('ses', status('cloudflare', true, false))).toEqual(['ses']);
    expect(missingProvidersForPolicy('round_robin', status('cloudflare', true, false))).toEqual([]);
    expect(missingProvidersForPolicy('round_robin', status('log', false, false))).toEqual([
      'cloudflare',
      'ses',
    ]);
  });
});
