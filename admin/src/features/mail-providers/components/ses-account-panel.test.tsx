import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import '@/i18n';
import { SESAccountPanel } from '@/features/mail-providers/components/ses-account-panel';
import type { OperatorSESAccount } from '@/features/mail-providers/services/ses-account-service';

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

function sesAccount(overrides: Partial<OperatorSESAccount> = {}): OperatorSESAccount {
  return {
    region: 'us-east-1',
    outcome: 'ok',
    provider_code: '',
    provider_status: 0,
    account: {
      production_access_enabled: true,
      sending_enabled: true,
      enforcement_status: 'HEALTHY',
      send_quota: { max_24_hour_send: 50000, max_send_rate: 14, sent_last_24_hours: 1250 },
    },
    checked_at: '2026-12-09T10:00:00Z',
    ...overrides,
  };
}

function stubAccount(...answers: Response[]) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    expect(String(input)).toContain('/v1/operator/mail-providers/ses-account');
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    return Promise.resolve((answer as Response).clone());
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function envelope(data: OperatorSESAccount) {
  return json({ code: 0, message: 'success', data });
}

describe('SESAccountPanel', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows a production account with its quota usage and send rate', async () => {
    stubAccount(envelope(sesAccount()));
    render(withQueryClient(<SESAccountPanel />));

    expect(await screen.findByText('Production access')).toBeInTheDocument();
    expect(screen.getByText('Sending enabled')).toBeInTheDocument();
    expect(screen.getByText(/HEALTHY/)).toBeInTheDocument();
    expect(screen.getByText('1,250 of 50,000')).toBeInTheDocument();
    expect(screen.getByText('14 per second')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3');
    expect(screen.queryByText('This SES account is in the sandbox')).not.toBeInTheDocument();
    expect(screen.queryByText('SES paused sending for this account')).not.toBeInTheDocument();
  });

  it('flags a sandbox account with a production access hint', async () => {
    stubAccount(
      envelope(
        sesAccount({
          account: {
            production_access_enabled: false,
            sending_enabled: true,
            enforcement_status: 'HEALTHY',
            send_quota: { max_24_hour_send: 200, max_send_rate: 1, sent_last_24_hours: 12 },
          },
        }),
      ),
    );
    render(withQueryClient(<SESAccountPanel />));

    expect(await screen.findByText('Sandbox')).toBeInTheDocument();
    expect(screen.getByText('This SES account is in the sandbox')).toBeInTheDocument();
    expect(screen.getByText(/Request production access in the SES console/)).toBeInTheDocument();
    expect(screen.getByText('12 of 200')).toBeInTheDocument();
  });

  it('warns when SES paused sending and shows an unlimited quota', async () => {
    stubAccount(
      envelope(
        sesAccount({
          account: {
            production_access_enabled: true,
            sending_enabled: false,
            enforcement_status: 'SHUTDOWN',
            send_quota: { max_24_hour_send: -1, max_send_rate: 100, sent_last_24_hours: 0 },
          },
        }),
      ),
    );
    render(withQueryClient(<SESAccountPanel />));

    expect(await screen.findByText('Sending paused')).toBeInTheDocument();
    expect(screen.getByText('SES paused sending for this account')).toBeInTheDocument();
    expect(screen.getByText(/SHUTDOWN/)).toBeInTheDocument();
    expect(screen.getByText('0 (no daily limit)')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('shows a provider refusal with its code and a permission hint', async () => {
    stubAccount(
      envelope(
        sesAccount({
          outcome: 'rejected',
          provider_code: 'ses.access_denied_exception',
          provider_status: 403,
          account: null,
        }),
      ),
    );
    render(withQueryClient(<SESAccountPanel />));

    expect(await screen.findByText('SES refused the account check')).toBeInTheDocument();
    expect(screen.getByText(/ses:GetAccount/)).toBeInTheDocument();
    expect(
      screen.getByText('Provider code: ses.access_denied_exception (HTTP 403)'),
    ).toBeInTheDocument();
  });

  it('shows an unavailable answer and checks again on request', async () => {
    const fetchMock = stubAccount(
      envelope(
        sesAccount({
          outcome: 'unavailable',
          provider_code: 'transport.unreachable',
          account: null,
        }),
      ),
      envelope(sesAccount()),
    );
    render(withQueryClient(<SESAccountPanel />));

    expect(await screen.findByText('SES did not answer the account check')).toBeInTheDocument();
    expect(screen.getByText('Provider code: transport.unreachable')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Production access')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('shows a load error when the API refuses the read', async () => {
    stubAccount(
      json({ code: 409, message: 'failed', error_code: 'MAILBOX.PROVIDER_NOT_CONFIGURED' }, 409),
    );
    render(withQueryClient(<SESAccountPanel />));

    expect(
      await screen.findByText('The SES account status could not be loaded.'),
    ).toBeInTheDocument();
  });
});
