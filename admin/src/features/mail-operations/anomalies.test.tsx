import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import '@/i18n';
import { HttpAnomaliesPage } from '@/features/mail-operations/components/http-anomalies-page';
import { MailOverviewPage } from '@/features/mail-operations/components/mail-overview-page';
import { PublicMailboxesPage } from '@/features/mail-operations/components/public-mailboxes-page';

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

const anomalyPayload = {
  code: 0,
  message: 'success',
  data: {
    items: [
      {
        id: 'anom-500',
        method: 'POST',
        path: '/v1/transactional/emails',
        status_code: 500,
        error_code: 'COMMON.INTERNAL',
        latency_ms: 420,
        request_id: 'req-500-abc',
        created_at: '2026-11-27T12:00:00Z',
        user_id: 9,
        detail: 'Upstream SMTP dial failed',
      },
      {
        id: 'anom-429',
        method: 'POST',
        path: '/v1/auth/login',
        status_code: 429,
        error_code: 'COMMON.RATE_LIMITED',
        latency_ms: 35,
        request_id: 'req-429-xyz',
        created_at: '2026-11-27T12:01:00Z',
      },
      {
        id: 'anom-slow',
        method: 'GET',
        path: '/v1/mailboxes/search',
        status_code: 200,
        error_code: '',
        latency_ms: 2640,
        request_id: 'req-slow-777',
        created_at: '2026-11-27T12:02:00Z',
      },
    ],
    summary: {
      server_errors_24h: 1,
      rate_limited_24h: 1,
      slow_requests_24h: 1,
      client_errors_24h: 1,
      health_status: 'critical',
    },
    meta: {
      current_page: 1,
      last_page: 1,
      per_page: 20,
      total: 3,
    },
  },
};

const frozenMailboxesPayload = {
  code: 0,
  message: 'success',
  data: [
    {
      id: 88,
      address: 'promo-user@zmail.example',
      user_id: 14,
      username: 'promo_user',
      status: 'frozen',
      freeze_reason: 'Bounce rate exceeded 15% threshold',
      bounce_count: 19,
      complaint_count: 2,
      daily_sent: 120,
      frozen_at: '2026-11-27T11:30:00Z',
    },
    {
      id: 89,
      address: 'clean-user@zmail.example',
      user_id: 15,
      username: 'clean_user',
      status: 'active',
      freeze_reason: '',
      bounce_count: 0,
      complaint_count: 0,
      daily_sent: 8,
      updated_at: '2026-11-27T11:00:00Z',
    },
  ],
  meta: {
    current_page: 1,
    last_page: 1,
    per_page: 20,
    total: 2,
  },
};

describe('Observability & risk control surfaces', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders KPI cards, filters by 5xx / 429 / slow pills, copies Request ID, and opens details', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json(anomalyPayload)));
    vi.stubGlobal('fetch', fetchMock);
    const onSearchChange = vi.fn();

    render(withQueryClient(<HttpAnomaliesPage search={{}} onSearchChange={onSearchChange} />));

    expect(await screen.findByText('/v1/transactional/emails')).toBeInTheDocument();
    expect(screen.getByText('5xx server errors (24h)')).toBeInTheDocument();
    expect(screen.getAllByText('429 rate-limited').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Slow requests (>2s)')).toBeInTheDocument();
    expect(screen.getByText('Critical')).toBeInTheDocument();
    expect(screen.getByText('2640 ms')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy Request ID req-500-abc' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('req-500-abc'));

    fireEvent.click(screen.getByRole('button', { name: '5xx server errors' }));
    expect(onSearchChange).toHaveBeenCalledWith({
      status_group: '5xx',
      page: undefined,
    });
    await waitFor(() => {
      expect(screen.getByText('req-500-abc')).toBeInTheDocument();
      expect(screen.queryByText('req-429-xyz')).not.toBeInTheDocument();
      expect(screen.queryByText('req-slow-777')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '429 rate-limited' }));
    expect(onSearchChange).toHaveBeenCalledWith({
      status_group: '429',
      page: undefined,
    });
    await waitFor(() => {
      expect(screen.getByText('req-429-xyz')).toBeInTheDocument();
      expect(screen.queryByText('req-500-abc')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '>2s slow requests' }));
    expect(onSearchChange).toHaveBeenCalledWith({
      status_group: 'slow',
      page: undefined,
    });
    await waitFor(() => {
      expect(screen.getByText('req-slow-777')).toBeInTheDocument();
      expect(screen.queryByText('req-429-xyz')).not.toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Inspect GET /v1/mailboxes/search' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Request anomaly details')).toBeInTheDocument();
    expect(within(dialog).getByText('GET /v1/mailboxes/search')).toBeInTheDocument();
  });

  it('falls back gracefully to the live audit failure feed when http-anomalies returns 404', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/v1/operator/http-anomalies')) {
        return Promise.resolve(
          json({ code: 404, error_code: 'COMMON.NOT_FOUND', message: 'not found' }, 404),
        );
      }
      return Promise.resolve(
        json({
          code: 0,
          message: 'success',
          data: [
            {
              id: 501,
              user_id: 2,
              actor_type: 'user',
              action: 'email.send',
              resource: 'emails',
              method: 'POST',
              path: '/v1/transactional/emails',
              status_code: 502,
              request_id: 'req-audit-502',
              created_at: '2026-11-27T11:55:00Z',
            },
          ],
          meta: { per_page: 50, has_more: false, next_cursor: null },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(withQueryClient(<HttpAnomaliesPage search={{}} onSearchChange={vi.fn()} />));

    expect(
      await screen.findByText(/Endpoint awaiting API upgrade — showing live audit failure feed/i),
    ).toBeInTheDocument();
    expect(screen.getByText('req-audit-502')).toBeInTheDocument();
    expect(screen.getByText('502 Bad Gateway')).toBeInTheDocument();
  });

  it('confirms before unfreezing or suspending a public mailbox and calls the operator endpoint', async () => {
    const fetchMock = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return Promise.resolve(json({ code: 0, message: 'success' }));
      }
      return Promise.resolve(json(frozenMailboxesPayload));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(withQueryClient(<PublicMailboxesPage search={{}} onSearchChange={vi.fn()} />));

    expect(await screen.findByText('promo-user@zmail.example')).toBeInTheDocument();
    expect(screen.getByText('Bounce rate exceeded 15% threshold')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Unfreeze outbound' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('Unfreeze outbound for promo-user@zmail.example?'),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST'),
    ).toBe(false);

    fireEvent.change(within(dialog).getByLabelText('Audit note (optional)'), {
      target: { value: 'Verified sender domain fix #402' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unfreeze outbound' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/operator/public-mailboxes/88/unfreeze',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ reason: 'Verified sender domain fix #402' }),
        }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('links both observability and circuit-breaker surfaces from MailOverviewPage', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        json({
          code: 0,
          message: 'success',
          data: {
            date: '2026-11-27',
            organizations: 3,
            members: 8,
            disabled_members: 0,
            mailboxes: 12,
            day: { sent: 10, failed: 0, queued: 0, delivered: 10, bounced: 0, complained: 0 },
            trend: [{ date: '2026-11-27', sent: 10, failed: 0, queued: 0 }],
          },
        }),
      ),
    );
    const onOpenAnomalies = vi.fn();
    const onOpenPublicMailboxes = vi.fn();

    render(
      withQueryClient(
        <MailOverviewPage
          search={{ date: '2026-11-27' }}
          onSearchChange={vi.fn()}
          onOpenDay={vi.fn()}
          onOpenAnomalies={onOpenAnomalies}
          onOpenPublicMailboxes={onOpenPublicMailboxes}
        />,
      ),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Open monitor' }));
    expect(onOpenAnomalies).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Manage mailboxes' }));
    expect(onOpenPublicMailboxes).toHaveBeenCalledTimes(1);
  });
});
