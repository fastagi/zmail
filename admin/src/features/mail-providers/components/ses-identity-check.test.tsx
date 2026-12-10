import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import '@/i18n';
import { MailProvidersPage } from '@/features/mail-providers/components/mail-providers-page';
import type { SESIdentityCheck } from '@/features/mail-providers/ses-identity-types';
import type { OperatorMailProviders } from '@/features/mail-providers/types';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });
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
    { provider: 'cloudflare', configured: true, default: false },
    {
      provider: 'ses',
      configured: true,
      default: true,
      region: 'eu-west-1',
      endpoint_host: 'email.eu-west-1.amazonaws.com',
      configuration_set: '',
      sns_events_configured: true,
    },
  ],
};

function identityResult(overrides: Partial<SESIdentityCheck>): SESIdentityCheck {
  return {
    address: 'noreply@mail.example.com',
    domain: 'mail.example.com',
    region: 'eu-west-1',
    outcome: 'checked',
    provider_code: '',
    provider_status: 0,
    sendable: true,
    identity: 'mail.example.com',
    identity_type: 'domain',
    checks: [],
    checked_at: '2026-12-09T10:00:00Z',
    ...overrides,
  };
}

function stubFetch(check: () => Response) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/ses-identity-checks') && init?.method === 'POST') {
      return Promise.resolve(check());
    }
    return Promise.resolve(json({ code: 0, message: 'success', data: sesStatus }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function checkBody(fetchMock: ReturnType<typeof stubFetch>) {
  const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/ses-identity-checks'));
  return JSON.parse(String(call?.[1]?.body)) as unknown;
}

describe('SESIdentityCheck', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('checks the default sender and shows a verified domain', async () => {
    const fetchMock = stubFetch(() =>
      json({
        code: 0,
        message: 'success',
        data: identityResult({
          checks: [
            {
              check: 'identity',
              status: 'pass',
              code: 'domain_identity_found',
              identity: 'mail.example.com',
              records: [],
            },
            {
              check: 'dkim',
              status: 'pass',
              code: 'dkim_signing',
              identity: 'mail.example.com',
              records: [],
            },
          ],
        }),
      }),
    );
    render(withQueryClient(<MailProvidersPage />));
    fireEvent.click(await screen.findByRole('button', { name: 'Check sender' }));

    expect(
      await screen.findByText('SES can send from noreply@mail.example.com'),
    ).toBeInTheDocument();
    expect(screen.getByText('Checked in SES region eu-west-1.')).toBeInTheDocument();
    expect(
      screen.getByText('The domain mail.example.com is an SES domain identity.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Easy DKIM signs mail for mail.example.com.')).toBeInTheDocument();
    expect(checkBody(fetchMock)).toEqual({ address: 'noreply@mail.example.com' });
  });

  it('checks the From field and explains a missing identity', async () => {
    const fetchMock = stubFetch(() =>
      json({
        code: 0,
        message: 'success',
        data: identityResult({
          address: 'hello@other.example',
          domain: 'other.example',
          sendable: false,
          identity: '',
          identity_type: '',
          checks: [
            {
              check: 'identity',
              status: 'fail',
              code: 'identity_missing',
              identity: 'other.example',
              records: [],
            },
          ],
        }),
      }),
    );
    render(withQueryClient(<MailProvidersPage />));
    fireEvent.change(await screen.findByLabelText('From'), {
      target: { value: 'hello@other.example' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check sender' }));

    expect(
      await screen.findByText('SES will refuse mail from hello@other.example'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Verify the domain other\.example .* in SES region eu-west-1/),
    ).toBeInTheDocument();
    expect(screen.getByText('Blocking')).toBeInTheDocument();
    expect(checkBody(fetchMock)).toEqual({ address: 'hello@other.example' });
  });

  it('lists the DKIM records to publish when DKIM is pending', async () => {
    stubFetch(() =>
      json({
        code: 0,
        message: 'success',
        data: identityResult({
          sendable: false,
          checks: [
            {
              check: 'dkim',
              status: 'warn',
              code: 'dkim_pending',
              identity: 'mail.example.com',
              records: [
                {
                  type: 'CNAME',
                  name: 'abc123._domainkey.mail.example.com',
                  value: 'abc123.dkim.amazonses.com',
                },
              ],
            },
          ],
        }),
      }),
    );
    render(withQueryClient(<MailProvidersPage />));
    fireEvent.click(await screen.findByRole('button', { name: 'Check sender' }));

    expect(
      await screen.findByText(
        'DKIM is pending for mail.example.com. Add the CNAME records below to its DNS.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('abc123._domainkey.mail.example.com')).toBeInTheDocument();
    expect(screen.getByText('abc123.dkim.amazonses.com')).toBeInTheDocument();
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
  });

  it('explains a refused lookup with the provider code', async () => {
    stubFetch(() =>
      json({
        code: 0,
        message: 'success',
        data: identityResult({
          outcome: 'rejected',
          provider_code: 'ses.access_denied_exception',
          provider_status: 403,
          sendable: false,
          identity: '',
          identity_type: '',
        }),
      }),
    );
    render(withQueryClient(<MailProvidersPage />));
    fireEvent.click(await screen.findByRole('button', { name: 'Check sender' }));

    expect(await screen.findByText('SES refused the identity lookup')).toBeInTheDocument();
    expect(
      screen.getByText('Provider code: ses.access_denied_exception (HTTP 403)'),
    ).toBeInTheDocument();
  });

  it('maps a not-configured refusal to copy', async () => {
    stubFetch(() =>
      json({ code: 409, message: 'failed', error_code: 'MAILBOX.PROVIDER_NOT_CONFIGURED' }, 409),
    );
    render(withQueryClient(<MailProvidersPage />));
    fireEvent.click(await screen.findByRole('button', { name: 'Check sender' }));

    expect(
      await screen.findByText('Amazon SES is not configured on the instance.'),
    ).toBeInTheDocument();
  });

  it('disables the check for an invalid From', async () => {
    const fetchMock = stubFetch(() => json({}));
    render(withQueryClient(<MailProvidersPage />));
    fireEvent.change(await screen.findByLabelText('From'), { target: { value: 'not-an-address' } });

    expect(screen.getByRole('button', { name: 'Check sender' })).toBeDisabled();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/ses-identity-checks'))).toBe(
      false,
    );
  });
});
